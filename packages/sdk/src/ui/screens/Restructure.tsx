import { useState } from 'react';
import { FamilyShieldError, formatDate, formatMoney, previewRestructure, remainingOf, resolveRestructure, restructureBlocker, restructureLimits } from '@familyshield/core';
import type { LoanCase, RestructureChange, RestructureKind } from '@familyshield/core';
import { useFs } from '../context';
import { Button, DollarInput, Notice, Screen } from '../kit';

const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Change my plan (D1): the borrower proposes a new plan for what's left on an
 * active loan, as a number of remaining payments or a monthly amount, sees the
 * new schedule, and sends it to every lender to approve. Opened from Repay.
 */
export function Restructure({ loan }: { loan: LoanCase }) {
  const { api, run, back, data, nameOf } = useFs();
  const { rules } = data.config;
  const today = data.eligibility.today;
  const left = remainingOf(loan);
  const limits = restructureLimits(loan, rules);
  const options = rules.restructureOptions;
  const blocker = restructureBlocker(loan, rules);

  const [kind, setKind] = useState<RestructureKind>(options[0] ?? 'term');
  // Start one step longer than today's plan, the most common ask; the borrower can go either way.
  const [months, setMonths] = useState(() => clamp(left.months + (left.months < limits.maxMonths ? 1 : -1), limits.minMonths, limits.maxMonths));
  // The monthly box starts at what that many payments would cost, rounded up to whole dollars.
  const [monthly, setMonthly] = useState(() => clamp(Math.ceil(left.total / months / 100) * 100, limits.minMonthly, limits.maxMonthly));

  const change: RestructureChange = kind === 'term' ? { kind, months } : { kind, monthly };
  let planMonths: number | null = null;
  let problem: string | null = blocker;
  if (!problem) {
    try {
      planMonths = resolveRestructure(loan, change, rules);
    } catch (e) {
      problem = e instanceof FamilyShieldError ? e.message : 'Choose a different plan.';
    }
  }
  const preview = planMonths ? previewRestructure(loan, planMonths, today, kind) : null;
  const lenders = loan.agreements.map((a) => nameOf(a.lenderId));
  const lenderList = lenders.length <= 2 ? lenders.join(' and ') : `${lenders.slice(0, -1).join(', ')} and ${lenders.at(-1)}`;

  const send = async () => {
    const after = await run(() => api.proposeRestructure(loan.id, change));
    if (after) back();
  };

  return (
    <Screen title="Change my plan">
      <section className="fs-card">
        <div className="fs-tiny fs-muted" style={{ fontWeight: 700 }}>TODAY’S PLAN</div>
        <div style={{ fontWeight: 800 }}>
          {plural(left.months, 'payment')} of {formatMoney(left.monthly)} left
        </div>
        <div className="fs-small fs-muted">{formatMoney(left.total)} still to repay, service fee included</div>
      </section>

      {options.length > 1 ? (
        <div role="group" aria-label="How to change it" className="fs-row" style={{ gap: 8 }}>
          <button type="button" className="fs-chip fs-grow" aria-pressed={kind === 'term'} onClick={() => setKind('term')}>
            Number of payments
          </button>
          <button type="button" className="fs-chip fs-grow" aria-pressed={kind === 'monthly'} onClick={() => setKind('monthly')}>
            Monthly amount
          </button>
        </div>
      ) : null}

      {kind === 'term' ? (
        <section className="fs-card" aria-labelledby="fs-plan-months">
          <h2 id="fs-plan-months" className="fs-h3">Payments left</h2>
          <div className="fs-stepper">
            <button type="button" className="fs-round" aria-label="Fewer payments" disabled={months <= limits.minMonths} onClick={() => setMonths(months - 1)}>
              −
            </button>
            <span className="fs-grow" style={{ textAlign: 'center', fontSize: 28, fontWeight: 800 }} aria-live="polite">
              {months}
            </span>
            <button type="button" className="fs-round" aria-label="More payments" disabled={months >= limits.maxMonths} onClick={() => setMonths(months + 1)}>
              +
            </button>
          </div>
          <div className="fs-tiny fs-muted" style={{ textAlign: 'center' }}>
            {limits.minMonths === limits.maxMonths ? `${plural(limits.maxMonths, 'payment')} only` : `From ${limits.minMonths} to ${limits.maxMonths} payments`}
          </div>
        </section>
      ) : (
        <div className="fs-field">
          <label htmlFor="fs-plan-monthly">Most I can pay each month</label>
          <DollarInput id="fs-plan-monthly" value={monthly} onChange={setMonthly} invalid={!!problem && !blocker} describedBy="fs-plan-monthly-help" />
          <div id="fs-plan-monthly-help" className="fs-tiny fs-muted">
            At least {formatMoney(limits.minMonthly)}. Each payment will be this or a little less.
          </div>
        </div>
      )}

      {problem ? (
        <div className="fs-small" role="status" style={{ color: '#8A1C1C', fontWeight: 600 }}>
          {problem}
        </div>
      ) : null}

      {preview ? (
        <section className="fs-card outline" aria-labelledby="fs-plan-preview">
          <h2 id="fs-plan-preview" className="fs-h3">Your new plan</h2>
          <div style={{ fontSize: 22, fontWeight: 800 }}>
            {plural(preview.months, 'payment')} of {formatMoney(preview.monthly)}
          </div>
          <div className="fs-small fs-muted">
            First on {formatDate(preview.firstDueDate)}, last on {formatDate(preview.lastDueDate)}. Same {formatMoney(preview.total)} in total: no extra fee or
            interest.
          </div>
          <div className="fs-quote fs-small">
            Each payment splits:{' '}
            {preview.installments[0]!.parts.map((p) => `${p.to === 'fee' ? 'service fee' : nameOf(p.to)} ${formatMoney(p.amount)}`).join(' · ')}
          </div>
          <details>
            <summary className="fs-small" style={{ fontWeight: 700, cursor: 'pointer' }}>
              See every payment
            </summary>
            <ol className="fs-small" style={{ margin: '8px 0 0', paddingLeft: 20 }}>
              {preview.installments.map((i) => (
                <li key={i.index}>
                  {formatDate(i.dueDate)}: {formatMoney(i.amount)}
                </li>
              ))}
            </ol>
          </details>
        </section>
      ) : null}

      <Notice>
        {lenderList} each get a private request to approve. Your plan changes only if everyone says yes; until then, keep paying as usual.
      </Notice>
      <Button onClick={send} disabled={!preview}>
        Send to {lenderList}
      </Button>
    </Screen>
  );
}
