import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULES,
  addMonths,
  cancelRestructure,
  createLoanCase,
  lenderAction,
  previewRestructure,
  proposeRestructure,
  recordPayment,
  remainingOf,
  repaymentSummary,
  requestPause,
  respondToPause,
  respondToRequest,
  respondToRestructure,
  restructureBlocker,
  restructureLimits,
  setOfferAccepted,
  signAsBorrower,
  signAsLender,
  sum,
} from '../src';
import type { LoanCase, Rules } from '../src';

const T0 = '2026-11-05T15:00:00.000Z';
const T1 = '2026-11-20T15:00:00.000Z';

/** Mom lends $1,000 and Maya $500 over 10 months: $1,575 with the 5% fee, $157.50 a month. */
function funded(amounts: [number, number] = [100_000, 50_000], months = 10): LoanCase {
  let loan = createLoanCase({
    id: 'loan_1',
    borrowerId: 'alex',
    circle: ['mom', 'maya'],
    reason: 'car',
    purpose: 'Car repair',
    amount: amounts[0] + amounts[1],
    months,
    now: T0,
  });
  loan = respondToRequest(loan, 'mom', { kind: 'offer', amount: amounts[0] }, T0);
  loan = respondToRequest(loan, 'maya', { kind: 'offer', amount: amounts[1] }, T0);
  loan = setOfferAccepted(setOfferAccepted(loan, 'mom', true), 'maya', true);
  loan = signAsBorrower(loan, T0);
  return signAsLender(signAsLender(loan, 'mom', T0), 'maya', T0);
}

const approveAll = (loan: LoanCase, at = T1) => respondToRestructure(respondToRestructure(loan, 'mom', true, at), 'maya', true, at);

/** What each recipient is owed across unpaid installments. */
function owedBy(loan: LoanCase): Record<string, number> {
  return Object.fromEntries(remainingOf(loan).owed.map((o) => [o.to, o.amount]));
}

/** Like redactForLender in the service: only my parts of the schedule. */
function asLender(loan: LoanCase, viewer: string): LoanCase {
  const copy = structuredClone(loan);
  copy.offers = copy.offers.filter((o) => o.memberId === viewer);
  copy.agreements = copy.agreements.filter((a) => a.lenderId === viewer);
  copy.schedule = copy.schedule.map((i) => {
    const parts = i.parts.filter((p) => p.to === viewer);
    return { ...i, parts, amount: sum(parts.map((p) => p.amount)) };
  });
  return copy;
}

describe('restructuring an active loan (D1)', () => {
  it('asks every lender, and flags it on their lender home', () => {
    const loan = proposeRestructure(funded(), { kind: 'term', months: 15 }, T1);
    expect(loan.restructure).toMatchObject({ status: 'pending', kind: 'term', months: 15, fromMonths: 10, approvals: { mom: null, maya: null } });
    expect(lenderAction(loan, 'mom')).toBe('restructure');
    expect(lenderAction(respondToRestructure(loan, 'mom', true, T1), 'mom')).toBeNull();
    expect(loan.schedule).toEqual(funded().schedule); // nothing changes until everyone approves
  });

  it('rebuilds the schedule to the cent once every lender approves', () => {
    const before = funded();
    let loan = proposeRestructure(before, { kind: 'term', months: 15 }, T1);
    loan = respondToRestructure(loan, 'mom', true, T1);
    expect(loan.restructure!.status).toBe('pending');
    loan = respondToRestructure(loan, 'maya', true, T1);

    expect(loan.restructure).toMatchObject({ status: 'approved', decidedAt: T1 });
    expect(loan.restructuresUsed).toBe(1);
    expect(loan.months).toBe(15);
    expect(loan.schedule).toHaveLength(15);
    // Each lender and the fee are owed exactly what they were before.
    expect(owedBy(loan)).toEqual(owedBy(before));
    expect(repaymentSummary(loan).total).toBe(157_500);
    expect(sum(loan.schedule.map((i) => i.amount))).toBe(157_500);
    // Every installment is its parts; payments differ by at most a cent per recipient.
    for (const i of loan.schedule) expect(i.amount).toBe(sum(i.parts.map((p) => p.amount)));
    expect(loan.schedule[0]!.amount).toBe(10_501); // $1,575 / 15, Maya's leftover cent first
    expect(loan.schedule[14]!.amount).toBe(10_499);
    // The plan starts on the old next due date, monthly after that.
    expect(loan.schedule[0]!.dueDate).toBe(before.schedule[0]!.dueDate);
    expect(loan.schedule[14]!.dueDate).toBe(addMonths(before.schedule[0]!.dueDate, 14));
    expect(loan.schedule.map((i) => i.index)).toEqual([...Array(15).keys()]);
  });

  it('keeps paid installments and only rebuilds what is left', () => {
    let loan = funded();
    for (let k = 0; k < 3; k++) loan = recordPayment(loan, T0);
    const paid = loan.schedule.slice(0, 3);
    const owed = owedBy(loan);
    loan = approveAll(proposeRestructure(loan, { kind: 'term', months: 4 }, T1));
    expect(loan.schedule).toHaveLength(7);
    expect(loan.months).toBe(7);
    expect(loan.schedule.slice(0, 3)).toEqual(paid);
    expect(owedBy(loan)).toEqual(owed);
    expect(loan.schedule.map((i) => i.index)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // Paying the rest finishes the loan with every lender repaid in full.
    while (loan.status === 'active') loan = recordPayment(loan, T1);
    expect(loan.status).toBe('repaid');
    expect(repaymentSummary(loan).paid).toBe(157_500);
  });

  it('splits awkward amounts exactly, with leftover cents on the first payments', () => {
    let loan = funded([66_700, 33_400], 7); // $1,001 at 5% = $50.05 fee
    loan = approveAll(proposeRestructure(loan, { kind: 'term', months: 9 }, T1));
    expect(owedBy(loan)).toEqual({ mom: 66_700, maya: 33_400, fee: 5_005 });
    const amounts = loan.schedule.map((i) => i.amount);
    expect(sum(amounts)).toBe(105_105);
    expect(Math.max(...amounts) - Math.min(...amounts)).toBeLessThanOrEqual(3); // one cent per recipient at most
    expect(amounts[0]).toBeGreaterThanOrEqual(amounts[8]!);
  });

  it('turns a monthly payment into the fewest payments that keep it at or under that', () => {
    const loan = proposeRestructure(funded(), { kind: 'monthly', monthly: 10_000 }, T1); // $1,575 at $100 → 16 payments
    expect(loan.restructure).toMatchObject({ kind: 'monthly', monthly: 10_000, months: 16 });
    const after = approveAll(loan);
    expect(Math.max(...after.schedule.map((i) => i.amount))).toBeLessThanOrEqual(10_000);
    // $105 a month: 15 payments would start at $105.01, so it takes 16.
    expect(proposeRestructure(funded(), { kind: 'monthly', monthly: 10_500 }, T1).restructure!.months).toBe(16);
    // At most 10 + 6 = 16 payments, so the lowest monthly payment is $99 ($90 would take 18).
    expect(() => proposeRestructure(funded(), { kind: 'monthly', monthly: 9_000 }, T1)).toThrow(/at least \$99/);
    expect(proposeRestructure(funded(), { kind: 'monthly', monthly: 9_900 }, T1).restructure!.months).toBe(16);
    expect(() => proposeRestructure(funded(), { kind: 'monthly', monthly: 10_050 }, T1)).toThrow(/whole-dollar/);
  });

  it('ends on any decline and leaves the schedule alone', () => {
    let loan = proposeRestructure(funded(), { kind: 'term', months: 15 }, T1);
    loan = respondToRestructure(loan, 'maya', false, T1);
    expect(loan.restructure).toMatchObject({ status: 'declined', decidedAt: T1 });
    expect(loan.schedule).toEqual(funded().schedule);
    expect(loan.restructuresUsed).toBe(0);
    expect(() => respondToRestructure(loan, 'mom', true, T1)).toThrow(/no new plan/);
    // A declined plan doesn't use up the allowance: the borrower can propose another.
    expect(proposeRestructure(loan, { kind: 'term', months: 12 }, T1).restructure!.status).toBe('pending');
  });

  it('enforces the limits', () => {
    const loan = funded();
    expect(restructureLimits(loan)).toEqual({ minMonths: 1, maxMonths: 16, minMonthly: 9_900, maxMonthly: 157_500 });
    // With plenty of room, the minimum payment setting is the floor: 63 payments of $25 would
    // start at $25.02 once each lender's share rounds up, so it takes $26.
    expect(restructureLimits(loan, { ...DEFAULT_RULES, restructureMaxExtraMonths: 100 }).minMonthly).toBe(2_600);
    expect(() => proposeRestructure(loan, { kind: 'monthly', monthly: 1_000 }, T1, { ...DEFAULT_RULES, restructureMaxExtraMonths: 100 })).toThrow(/at least \$26/);
    expect(() => proposeRestructure(loan, { kind: 'term', months: 10 }, T1)).toThrow(/already have 10 payments left/);
    expect(() => proposeRestructure(loan, { kind: 'term', months: 17 }, T1)).toThrow(/1 to 16/);
    expect(() => proposeRestructure(loan, { kind: 'term', months: 0 }, T1)).toThrow(/1 to 16/);
    expect(() => proposeRestructure(loan, { kind: 'term', months: 2.5 }, T1)).toThrow(/whole number/);
    // Fewer payments to finish sooner are fine too.
    expect(approveAll(proposeRestructure(loan, { kind: 'term', months: 3 }, T1)).schedule).toHaveLength(3);
    // One approved restructuring per loan by default.
    const done = approveAll(proposeRestructure(loan, { kind: 'term', months: 12 }, T1));
    expect(restructureBlocker(done)).toMatch(/already changed the plan/);
    expect(() => proposeRestructure(done, { kind: 'term', months: 14 }, T1)).toThrow(/already changed the plan/);
  });

  it('takes its options and limits from the settings', () => {
    const rules: Rules = { ...DEFAULT_RULES, restructureOptions: ['term'], restructureMaxExtraMonths: 2, restructureMinPayment: 20_000, maxRestructures: 2 };
    const loan = funded();
    expect(() => proposeRestructure(loan, { kind: 'monthly', monthly: 10_000 }, T1, rules)).toThrow(/isn’t offered/);
    // $1,575 at $200 minimum → at most 7 payments, even though 10 + 2 would allow 12.
    expect(restructureLimits(loan, rules)).toMatchObject({ maxMonths: 7, minMonthly: 22_600 }); // 7 × $225 is exact, but the first payment would be $225.01
    let twice = approveAll(proposeRestructure(loan, { kind: 'term', months: 7 }, T1, rules));
    twice = approveAll(proposeRestructure(twice, { kind: 'term', months: 5 }, T1, rules));
    expect(twice.restructuresUsed).toBe(2);
    expect(restructureBlocker(twice, rules)).toMatch(/2 times/);
    expect(restructureBlocker(loan, { ...DEFAULT_RULES, maxRestructures: 0 })).toMatch(/isn’t offered/);
    expect(restructureBlocker(loan, { ...DEFAULT_RULES, restructureOptions: [] })).toMatch(/isn’t offered/);
  });

  it('waits for a pending pause, and the other way round', () => {
    const paused = requestPause(funded(), T0);
    expect(() => proposeRestructure(paused, { kind: 'term', months: 12 }, T1)).toThrow(/pause/);
    const proposed = proposeRestructure(funded(), { kind: 'term', months: 12 }, T1);
    expect(() => requestPause(proposed, T1)).toThrow(/new plan/);
    // After the pause is answered, a plan can be proposed; it starts from the moved dates.
    const afterPause = respondToPause(respondToPause(paused, 'mom', true), 'maya', true);
    const after = approveAll(proposeRestructure(afterPause, { kind: 'term', months: 12 }, T1));
    expect(after.schedule[0]!.dueDate).toBe(afterPause.schedule[0]!.dueDate);
  });

  it('starts a month from approval when the next payment is already late', () => {
    const loan = proposeRestructure(funded(), { kind: 'term', months: 12 }, T0);
    const late = '2027-02-20T12:00:00.000Z'; // the first due date (Dec 5) has passed
    const after = approveAll(loan, late);
    expect(after.schedule[0]!.dueDate).toBe('2027-03-20');
  });

  it('can be cancelled, and is dropped when the loan is paid off', () => {
    const loan = proposeRestructure(funded(), { kind: 'term', months: 12 }, T1);
    expect(cancelRestructure(loan).restructure).toBeNull();
    expect(() => cancelRestructure(funded())).toThrow(/no new plan/);
    let paidOff = loan;
    while (paidOff.status === 'active') paidOff = recordPayment(paidOff, T1);
    expect(paidOff.restructure).toBeNull();
    // A payment that doesn't finish the loan keeps the proposal; the plan is rebuilt from what's left.
    const onePaid = recordPayment(loan, T1);
    expect(onePaid.restructure!.status).toBe('pending');
    expect(approveAll(onePaid).schedule).toHaveLength(13);
  });

  it('previews the new plan, and a lender sees only their own share', () => {
    const loan = funded();
    const p = previewRestructure(loan, 15, '2026-11-20', 'term');
    expect(p).toMatchObject({ fromMonths: 10, months: 15, fromMonthly: 15_750, monthly: 10_501, total: 157_500 });
    expect(p.installments).toHaveLength(15);
    const mom = previewRestructure(asLender(loan, 'mom'), 15, '2026-11-20');
    expect(mom).toMatchObject({ fromMonthly: 10_000, total: 100_000 });
    expect(sum(mom.installments.map((i) => i.amount))).toBe(100_000);
    expect(mom.installments[0]!.amount).toBe(6_667); // $1,000 / 15, the extra cent first
  });

  it('only lenders on the loan can answer, once', () => {
    const loan = proposeRestructure(funded(), { kind: 'term', months: 12 }, T1);
    expect(() => respondToRestructure(loan, 'lisa', true, T1)).toThrow(/not a lender/);
    const once = respondToRestructure(loan, 'mom', true, T1);
    expect(() => respondToRestructure(once, 'mom', false, T1)).toThrow(/already answered/);
  });
});
