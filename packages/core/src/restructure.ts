import { DEFAULT_RULES } from './config';
import type { Rules } from './config';
import { addMonths, toIsoDate } from './dates';
import type { IsoDate, IsoTimestamp } from './dates';
import { invariant } from './errors';
import { splitEvenly, sum } from './money';
import type { Cents } from './money';
import type { Installment, InstallmentPart, LoanCase, PersonId, RestructureKind } from './types';

/**
 * Restructuring an active loan (D1): beyond the one-month pause, the borrower can
 * propose a new plan for what is still owed, as a different number of remaining
 * payments or as a target monthly payment. Every lender must approve, as with a
 * pause; any decline ends the proposal. When all approve, the unpaid part of the
 * schedule is rebuilt to the cent: each lender gets back exactly what they are
 * still owed, and the remaining fee is spread the same way.
 *
 * Like loan.ts, every function takes a LoanCase and returns a new one (or throws).
 * The read-only helpers also work on a loan as a lender receives it
 * (redactForLender): then every amount is that lender's own share.
 */

const clone = <T>(value: T): T => structuredClone(value);
const dollars = (c: Cents) => `$${(c / 100).toLocaleString('en-US')}`;

/** What the borrower asks for: a number of remaining payments, or a monthly payment. */
export type RestructureChange = { kind: 'term'; months: number } | { kind: 'monthly'; monthly: Cents };

/** What is still owed: unpaid installments, and how much goes to whom. */
export interface Remaining {
  /** Unpaid installments. */
  months: number;
  /** Everything still owed, fee included. */
  total: Cents;
  /** Per recipient (each lender, then 'fee'), in schedule order. */
  owed: InstallmentPart[];
  /** Today's next payment, or 0 when nothing is left. */
  monthly: Cents;
}

export function remainingOf(loan: LoanCase): Remaining {
  const unpaid = loan.schedule.filter((i) => !i.paidAt);
  const owed = new Map<InstallmentPart['to'], Cents>();
  for (const i of unpaid) for (const p of i.parts) owed.set(p.to, (owed.get(p.to) ?? 0) + p.amount);
  const parts = [...owed].map(([to, amount]) => ({ to, amount }));
  return { months: unpaid.length, total: sum(parts.map((p) => p.amount)), owed: parts, monthly: unpaid[0]?.amount ?? 0 };
}

/** The range of remaining payments a new plan may have (settings: restructure_…). */
export interface RestructureLimits {
  minMonths: number;
  maxMonths: number;
  /**
   * The smallest whole-dollar monthly payment allowed (the minimum payment setting, or
   * whatever it takes to finish within maxMonths), and the one that pays it all at once.
   */
  minMonthly: Cents;
  maxMonthly: Cents;
}

export function restructureLimits(loan: LoanCase, rules: Rules = DEFAULT_RULES): RestructureLimits {
  const r = remainingOf(loan);
  // Every payment must be at least the minimum, so there can't be more payments than that allows.
  const byPayment = Math.max(1, Math.floor(r.total / Math.max(1, rules.restructureMinPayment)));
  const maxMonths = Math.max(1, Math.min(r.months + rules.restructureMaxExtraMonths, byPayment));
  // The lowest whole-dollar monthly payment that still fits in maxMonths payments.
  let fits = Math.ceil(r.total / maxMonths / 100) * 100;
  while (r.total > 0 && monthsForMonthly(r.owed, fits) > maxMonths) fits += 100;
  const maxMonthly = Math.ceil(r.total / 100) * 100;
  return {
    minMonths: 1,
    maxMonths,
    minMonthly: Math.min(Math.max(rules.restructureMinPayment, fits), maxMonthly),
    maxMonthly,
  };
}

/** The largest payment when `owed` is spread over `months`: each recipient's share rounds up by at most a cent. */
function largestPayment(owed: InstallmentPart[], months: number): Cents {
  return sum(owed.map((o) => Math.ceil(o.amount / months)));
}

/**
 * How many payments a monthly target means: the fewest that keep every payment at or
 * under it, counting the cent each lender's share may round up by.
 */
export function monthsForMonthly(owed: InstallmentPart[], monthly: Cents): number {
  const total = sum(owed.map((o) => o.amount));
  let months = Math.max(1, Math.ceil(total / monthly));
  while (largestPayment(owed, months) > monthly && months < total) months += 1;
  return months;
}

/** Why the borrower can't propose a new plan right now, or null if they can. */
export function restructureBlocker(loan: LoanCase, rules: Rules = DEFAULT_RULES): string | null {
  if (rules.restructureOptions.length === 0 || rules.maxRestructures <= 0) return 'Changing the plan isn’t offered on this loan.';
  if (loan.status !== 'active') return 'You can only change the plan of an active loan.';
  if (loan.restructure?.status === 'pending') return 'A new plan is already waiting for an answer.';
  if (loan.pause?.status === 'pending') return 'Wait for the answer on your pause before proposing a new plan.';
  if (loan.restructuresUsed >= rules.maxRestructures) {
    return rules.maxRestructures === 1 ? 'You’ve already changed the plan on this loan.' : `You’ve changed the plan ${rules.maxRestructures} times on this loan, the most allowed.`;
  }
  if (remainingOf(loan).months === 0) return 'This loan is already repaid.';
  return null;
}

/** Checks a change against the settings and turns it into a number of remaining payments. */
export function resolveRestructure(loan: LoanCase, change: RestructureChange, rules: Rules = DEFAULT_RULES): number {
  invariant(rules.restructureOptions.includes(change.kind), 'INVALID_INPUT', 'That kind of change isn’t offered.');
  const r = remainingOf(loan);
  const limits = restructureLimits(loan, rules);
  let months: number;
  if (change.kind === 'term') {
    months = change.months;
    invariant(Number.isInteger(months), 'INVALID_INPUT', 'Choose a whole number of payments.');
  } else {
    invariant(
      Number.isInteger(change.monthly) && change.monthly > 0 && change.monthly % 100 === 0,
      'INVALID_INPUT',
      'Choose a whole-dollar monthly payment.',
    );
    invariant(change.monthly >= limits.minMonthly, 'INVALID_INPUT', `Monthly payments must be at least ${dollars(limits.minMonthly)}.`);
    months = monthsForMonthly(r.owed, change.monthly);
  }
  invariant(
    months >= limits.minMonths && months <= limits.maxMonths,
    'INVALID_INPUT',
    limits.maxMonths === 1
      ? 'What’s left can only be repaid in one payment.'
      : `Choose ${limits.minMonths} to ${limits.maxMonths} remaining payments.`,
  );
  invariant(months !== r.months, 'INVALID_INPUT', `You already have ${r.months} payment${r.months === 1 ? '' : 's'} left. Choose a different plan.`);
  return months;
}

/** When the first payment of a new plan is due: the next due date, or a month from today if that has passed. */
export function restructureStart(loan: LoanCase, today: IsoDate): IsoDate {
  const next = loan.schedule.find((i) => !i.paidAt);
  if (next && next.dueDate >= today) return next.dueDate;
  return addMonths(today, 1);
}

/**
 * The schedule after a restructuring into `months` remaining payments: paid
 * installments stay as they are; what each recipient is still owed is spread
 * evenly over the new payments (leftover cents go to the earliest ones), so
 * every lender gets back exactly what they're owed, to the cent. Also the preview.
 */
export function restructuredSchedule(loan: LoanCase, months: number, today: IsoDate): Installment[] {
  invariant(Number.isInteger(months) && months >= 1, 'INVALID_INPUT', 'Choose at least one payment.');
  const paid = loan.schedule.filter((i) => i.paidAt);
  const { owed } = remainingOf(loan);
  const start = restructureStart(loan, today);
  const splits = owed.map((o) => ({ to: o.to, parts: splitEvenly(o.amount, months) }));
  const rebuilt = Array.from({ length: months }, (_, k): Installment => {
    const parts = splits.map((s) => ({ to: s.to, amount: s.parts[k]! }));
    return { index: paid.length + k, dueDate: addMonths(start, k), amount: sum(parts.map((p) => p.amount)), parts };
  });
  return [...paid.map((i) => ({ ...i })), ...rebuilt];
}

/** A preview for the borrower's screen and the lender's answer card. */
export interface RestructurePreview {
  kind: RestructureKind;
  /** Remaining payments, before and after. */
  fromMonths: number;
  months: number;
  /** The next payment, before and after (the first new ones may be a cent higher). */
  fromMonthly: Cents;
  monthly: Cents;
  /** The new plan's last payment date. */
  lastDueDate: IsoDate;
  firstDueDate: IsoDate;
  /** Unchanged: what is still owed, fee included. */
  total: Cents;
  /** The new unpaid installments. */
  installments: Installment[];
}

export function previewRestructure(loan: LoanCase, months: number, today: IsoDate, kind: RestructureKind = 'term'): RestructurePreview {
  const r = remainingOf(loan);
  const schedule = restructuredSchedule(loan, months, today);
  const installments = schedule.filter((i) => !i.paidAt);
  return {
    kind,
    fromMonths: r.months,
    months,
    fromMonthly: r.monthly,
    monthly: installments[0]?.amount ?? 0,
    firstDueDate: installments[0]!.dueDate,
    lastDueDate: installments[installments.length - 1]!.dueDate,
    total: r.total,
    installments,
  };
}

/** The borrower proposes a new plan. Every lender on the loan is asked. */
export function proposeRestructure(loan: LoanCase, change: RestructureChange, now: IsoTimestamp, rules: Rules = DEFAULT_RULES): LoanCase {
  const blocker = restructureBlocker(loan, rules);
  invariant(!blocker, loan.restructuresUsed >= rules.maxRestructures && loan.status === 'active' ? 'LIMIT_REACHED' : 'INVALID_STATE', blocker ?? '');
  const months = resolveRestructure(loan, change, rules);
  const next = clone(loan);
  next.restructure = {
    status: 'pending',
    kind: change.kind,
    months,
    ...(change.kind === 'monthly' ? { monthly: change.monthly } : {}),
    fromMonths: remainingOf(loan).months,
    requestedAt: now,
    approvals: Object.fromEntries(next.agreements.map((a) => [a.lenderId, null])),
  };
  return next;
}

export function cancelRestructure(loan: LoanCase): LoanCase {
  invariant(loan.restructure?.status === 'pending', 'INVALID_STATE', 'There is no new plan to cancel.');
  const next = clone(loan);
  next.restructure = null;
  return next;
}

/**
 * Each lender answers privately. All must approve; any decline ends the proposal.
 * On the last approval the unpaid schedule is rebuilt from that day.
 */
export function respondToRestructure(loan: LoanCase, lenderId: PersonId, approve: boolean, now: IsoTimestamp): LoanCase {
  invariant(loan.restructure?.status === 'pending', 'INVALID_STATE', 'There is no new plan to answer.');
  invariant(lenderId in loan.restructure.approvals, 'FORBIDDEN', 'You are not a lender on this loan.');
  invariant(loan.restructure.approvals[lenderId] === null, 'INVALID_STATE', 'You have already answered.');
  const next = clone(loan);
  const proposal = next.restructure!;
  proposal.approvals[lenderId] = approve;
  const answers = Object.values(proposal.approvals);
  if (answers.some((a) => a === false)) {
    proposal.status = 'declined';
    proposal.decidedAt = now;
  } else if (answers.every((a) => a === true)) {
    proposal.status = 'approved';
    proposal.decidedAt = now;
    next.restructuresUsed += 1;
    next.schedule = restructuredSchedule(next, proposal.months, toIsoDate(now));
    next.months = next.schedule.length;
  }
  return next;
}
