import { useCallback, useEffect, useState } from 'react';
import { addMonths, daysBetween, formatDate } from '@familyshield/core';
import type { MockupClock } from '@familyshield/core';
import { BankDashboard } from '../BankDashboard';
import { host } from '../host';

/**
 * The bank's view for the live showcase (bank.html): BlueRiver staff watching
 * every customer's FamilyShield activity live, with the mockup calendar to
 * skip ahead so repayments come due.
 */
export function BankPage() {
  const [clock, setClock] = useState<MockupClock | null>(null);
  const [people, setPeople] = useState<number | null>(null);

  const refresh = useCallback(() => {
    void host.clock().then(setClock).catch(() => undefined);
    void host.people().then((p) => setPeople(p.length)).catch(() => undefined);
  }, []);
  useEffect(() => {
    refresh();
    return host.subscribe(refresh);
  }, [refresh]);

  const today = clock?.today;
  const skip = (days: number) => void host.skipAhead(days).then(setClock);
  const reset = () => {
    if (window.confirm('Delete every account, request and loan, and start the showcase empty?')) void host.reset().then(refresh);
  };

  return (
    <div className="demo">
      <header className="demo-bar">
        <div className="demo-brand">BlueRiver Bank · FamilyShield dashboard</div>
        {people !== null ? <span className="seg-label">{people} signed up</span> : null}
        <div className="seg" role="group" aria-label="Mockup date">
          <span className="seg-label seg-date">
            {today ? formatDate(today) : 'Today'}
            {clock?.daysAhead ? <span className="ahead"> · +{clock.daysAhead} days</span> : null}
          </span>
          <button type="button" onClick={() => skip(7)} disabled={!today}>
            +1 week
          </button>
          <button type="button" onClick={() => today && skip(daysBetween(today, addMonths(today, 1)))} disabled={!today}>
            +1 month
          </button>
        </div>
        <button type="button" className="reset" onClick={reset}>
          Reset
        </button>
      </header>
      <div className="stage">
        <BankDashboard />
      </div>
    </div>
  );
}
