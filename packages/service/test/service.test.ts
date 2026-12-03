import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_FILES, CsvDataError, FamilyShieldService, parseContact, parseCsv, readDatabase, toCsv, writeActivity } from '../src';
import type { CsvFiles, CsvStorage } from '../src';

// Tests run from packages/service; the real fake database lives in data/ at the repo root.
const DATA_DIR = resolve(process.cwd(), '../../data');

function loadDataDir(): CsvFiles {
  return Object.fromEntries(
    readdirSync(DATA_DIR)
      .filter((f) => f.endsWith('.csv'))
      .map((f) => [f, readFileSync(resolve(DATA_DIR, f), 'utf8')]),
  );
}

function memoryStorage(initial: CsvFiles): CsvStorage & { files: CsvFiles } {
  const store = { files: { ...initial } };
  return {
    get files() {
      return store.files;
    },
    read: () => ({ ...store.files }),
    write: (activity) => {
      store.files = { ...store.files, ...activity };
    },
  };
}

/** Maya offers $500 and Lisa declines, answered by hand (nobody replies automatically in data/). */
function familyAnswers(svc: FamilyShieldService, loanId: string) {
  svc.respond('maya', loanId, { kind: 'offer', amount: 50_000, note: 'You’ve got this.' });
  svc.respond('lisa', loanId, { kind: 'decline', note: 'Wish I could right now.' });
}

/** A scripted relative for the tests of the auto-reply feature itself. */
const SCRIPTED_MAYA = {
  'auto_replies.csv':
    'member_id,reply_after_seconds,reply,offer_amount,note,auto_sign,auto_approve_pause\nmaya,2.5,offer,500,You’ve got this.,yes,yes\nlisa,4.5,decline,,Wish I could.,no,no\n',
};

/** A service on a copy of data/ with a clock we control. */
function setup(overrides: CsvFiles = {}) {
  let t = Date.parse('2026-11-05T15:00:00.000Z');
  const storage = memoryStorage({ ...loadDataDir(), ...overrides });
  const svc = new FamilyShieldService(storage, { now: () => new Date(t), random: () => 0.5 });
  const advance = (ms: number) => {
    t += ms;
    svc.tick();
  };
  return { svc, storage, advance };
}

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const rows = [
      ['a', 'b,c', 'say "hi"'],
      ['multi\nline', ' padded ', ''],
    ];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('handles CRLF line endings, a BOM and blank lines', () => {
    expect(parseCsv('﻿id,name\r\n1,Ann\r\n\r\n2,Bo\r\n')).toEqual([
      ['id', 'name'],
      ['1', 'Ann'],
      ['2', 'Bo'],
    ]);
  });
});

describe('reading data/', () => {
  it('npm run data:reset knows every activity table', () => {
    const script = readFileSync(resolve(DATA_DIR, '../scripts/data.mjs'), 'utf8');
    const listed = [...script.match(/const ACTIVITY = \[([\s\S]*?)\]/)![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...listed].sort()).toEqual([...ACTIVITY_FILES].sort());
  });

  it('reads every table in the repo', () => {
    const db = readDatabase(loadDataDir());
    expect(db.rules.feeRate).toBe(0.05);
    expect(db.rules.terms).toEqual([6, 10, 12]);
    expect([db.rules.termMin, db.rules.termMax]).toEqual([3, 24]);
    expect(db.people.find((p) => p.id === 'alex')!.openingBalance).toBe(432_850);
    expect(db.rewards.map((r) => r.id)).toEqual(['dinner', 'trip', 'activity']);
    expect(db.autoReplies).toEqual([]); // nobody answers on their own in the shared data
  });

  it('points at the exact cell when a hand edit is wrong', () => {
    const files = { ...loadDataDir(), 'people.csv': 'id,first_name,opening_balance\nalex,Alex,lots\n' };
    expect(() => readDatabase(files)).toThrow(CsvDataError);
    expect(() => readDatabase(files)).toThrow(/people\.csv, line 2, column "opening_balance"/);
  });

  it('reads the request defaults, offer amounts, reasons and example transactions', () => {
    const db = readDatabase(loadDataDir());
    expect(db.rules.defaultAmount).toBe(150_000);
    expect(db.rules.defaultTerm).toBe(10);
    expect(db.rules.offerAmounts).toEqual([25_000, 50_000, 100_000]);
    expect(db.reasons.map((r) => r.id)).toEqual(['car', 'medical', 'job']);
    expect(db.reasons[1]!.template).toContain('didn’t fully cover, and');
    expect(db.exampleTransactions.map((t) => [t.name, t.amount])).toEqual([
      ['Corner Grocery', -8_624],
      ['Westside Auto Shop', -32_000],
      ['Payroll deposit', 250_000],
    ]);
  });

  it('rejects request defaults the rules don’t allow', () => {
    const base = loadDataDir();
    const term = { ...base, 'settings.csv': base['settings.csv']!.replace('default_term_months,10,', 'default_term_months,30,') };
    expect(() => readDatabase(term)).toThrow(/default_term_months/);
    // A default term that isn't a suggestion is fine, as long as it's in range.
    const unlisted = { ...base, 'settings.csv': base['settings.csv']!.replace('default_term_months,10,', 'default_term_months,9,') };
    expect(readDatabase(unlisted).rules.defaultTerm).toBe(9);
    const centsDefault = { ...base, 'settings.csv': base['settings.csv']!.replace('default_request,1500,', 'default_request,1500.50,') };
    expect(() => readDatabase(centsDefault)).toThrow(/whole dollars/);
    const amount = { ...base, 'settings.csv': base['settings.csv']!.replace('default_request,1500,', 'default_request,9000,') };
    expect(() => readDatabase(amount)).toThrow(/default_request/);
    const reason = { ...base, 'reasons.csv': 'id,label,template\nrent,Rent,Behind on rent\n' };
    expect(() => readDatabase(reason)).toThrow(/reasons\.csv, line 2, column "id"/);
  });

  it('rejects term limits that don’t make sense', () => {
    const base = loadDataDir();
    const set = (from: string, to: string) => ({ ...base, 'settings.csv': base['settings.csv']!.replace(from, to) });
    expect(() => readDatabase(set('min_term_months,3,', 'min_term_months,30,'))).toThrow(/min_term_months is larger/);
    expect(() => readDatabase(set('min_term_months,3,', 'min_term_months,0,'))).toThrow(/at least 1/);
    expect(() => readDatabase(set('terms_months,6|10|12,', 'terms_months,6|10|36,'))).toThrow(/terms_months 36 must be between/);
    expect(() => readDatabase(set('max_term_months,24,', 'max_term_months,soon,'))).toThrow(/settings\.csv, line \d+, column "value"/);
  });

  it('keeps “custom” for the borrower’s own words, not a row in reasons.csv', () => {
    const base = loadDataDir();
    const files = { ...base, 'reasons.csv': base['reasons.csv']! + 'custom,Mine,My own\n' };
    expect(() => readDatabase(files)).toThrow(/reasons\.csv, line \d+, column "id"/);
  });

  it('falls back to the built-in reasons when reasons.csv is missing', () => {
    const { 'reasons.csv': _omit, ...files } = loadDataDir();
    expect(readDatabase(files).reasons.map((r) => r.label)).toContain('Car repair');
  });

  it('accepts friendly money formats', () => {
    const base = loadDataDir();
    const files = { ...base, 'people.csv': base['people.csv']!.replace('4328.50', '"$4,328.5"') };
    expect(readDatabase(files).people[0]!.openingBalance).toBe(432_850);
  });
});

describe('the service over CSVs', () => {
  it('runs the whole family story and writes it to the activity tables', () => {
    const { svc, storage, advance } = setup();

    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'Car broke down', amount: 150_000, months: 10 });
    advance(5_000);
    // Nobody answers on their own: everyone in the circle replies by hand.
    expect(svc.myLoan('alex')!.offers.every((o) => o.status === 'pending')).toBe(true);
    familyAnswers(svc, loan.id);
    const offers = svc.myLoan('alex')!.offers.map((o) => `${o.memberId}:${o.status}`);
    expect(offers).toEqual(['mom:pending', 'maya:offered', 'lisa:declined']);

    // Mom only sees her own row
    expect(svc.incoming('mom')[0]!.offers.map((o) => o.memberId)).toEqual(['mom']);
    svc.respond('mom', loan.id, { kind: 'offer', amount: 100_000 });
    svc.setOfferAccepted('alex', loan.id, 'mom', true);
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.signAsBorrower('alex', loan.id);
    advance(2_000);
    // Maya doesn't sign on her own: someone switches to her and signs.
    expect(svc.myLoan('alex')!.agreements.find((a) => a.lenderId === 'maya')!.lenderSignedAt).toBeUndefined();
    svc.signAsLender('maya', loan.id);
    expect(svc.myLoan('alex')!.status).toBe('signing');
    svc.signAsLender('mom', loan.id);
    expect(svc.myLoan('alex')!.status).toBe('active');

    expect(svc.account('alex').balance).toBe(432_850 + 150_000);
    expect(svc.account('mom').balance).toBe(1_864_210 - 100_000);
    expect(svc.account('maya').balance).toBe(620_000 - 50_000);

    for (let i = 0; i < 10; i++) svc.makePayment('alex', loan.id);
    const done = svc.myLoan('alex')!;
    expect(done.status).toBe('repaid');
    expect(done.points).toBe(1_200);
    expect(svc.account('alex').balance).toBe(432_850 + 150_000 - 157_500);
    expect(svc.account('mom').balance).toBe(1_864_210);

    svc.claimReward('alex', loan.id, 'trip');
    expect(svc.myLoan('alex')!.claimedRewards.trip).toMatch(/^FS-HARBORLINE-\d{4}$/);

    // It's all in the CSVs, in dollars
    expect(storage.files['loans.csv']).toContain(',1500.00,10,repaid,');
    expect(storage.files['agreements.csv']).toContain(',mom,1000.00,0,50.00,1050.00,');
    expect(storage.files['installments.csv']!.split('\n').filter(Boolean)).toHaveLength(11);
    expect(storage.files['claimed_rewards.csv']).toContain(',trip,FS-HARBORLINE-');
  });

  it('picks up hand edits to the CSVs on the next call', () => {
    const { svc, storage } = setup();
    storage.files['settings.csv'] = storage.files['settings.csv']!.replace('fee_rate_percent,5,', 'fee_rate_percent,3,');
    storage.files['people.csv'] = storage.files['people.csv']!.replace('4328.50', '9999.99');
    expect(svc.config().rules.feeRate).toBe(0.03);
    expect(svc.account('alex').balance).toBe(999_999);
  });

  it('serves reasons and example transactions without counting them in the balance', () => {
    const { svc } = setup();
    expect(svc.config().reasons).toHaveLength(3);
    const account = svc.account('alex');
    expect(account.balance).toBe(432_850);
    expect(account.exampleTransactions).toHaveLength(3);
  });

  it('reads back exactly what it wrote', () => {
    const { svc, storage, advance } = setup();
    const loan = svc.createRequest('alex', { reason: 'medical', purpose: 'Bill, "urgent"\nsecond line', amount: 100_000, months: 6 });
    familyAnswers(svc, loan.id);
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.signAsBorrower('alex', loan.id);
    svc.signAsLender('maya', loan.id);
    svc.makePayment('alex', loan.id);
    svc.requestPause('alex', loan.id);
    const db = readDatabase(storage.files);
    expect(writeActivity(db)).toEqual(Object.fromEntries(Object.keys(writeActivity(db)).map((f) => [f, storage.files[f]])));
    expect(db.loans[0]!.purpose).toBe('Bill, "urgent"\nsecond line');
  });

  it('sends any amount, any term and the borrower’s own reason, and reads them back', () => {
    const { svc, storage } = setup();
    const loan = svc.createRequest('alex', { reason: 'custom', reasonLabel: 'Broken water heater', purpose: 'Cold showers, ugh', amount: 133_700, months: 7 });
    expect(loan).toMatchObject({ reason: 'custom', reasonLabel: 'Broken water heater', amount: 133_700, months: 7 });
    expect(storage.files['loans.csv']).toContain('custom,Broken water heater,');
    const back = readDatabase(storage.files).loans[0]!;
    expect(back).toMatchObject({ reason: 'custom', reasonLabel: 'Broken water heater', amount: 133_700, months: 7 });
    // The lender sees the borrower's own words on the request.
    expect(svc.incoming('maya')[0]!.reasonLabel).toBe('Broken water heater');
  });

  it('reads loans saved before own reasons existed', () => {
    const { svc, storage } = setup();
    svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    // Drop the reason_label column, as in a loans.csv written by an older version.
    const old = storage.files['loans.csv']!.split('\n').map((line) => line.split(',').filter((_, i) => i !== 3).join(',')).join('\n');
    const loan = readDatabase({ ...storage.files, 'loans.csv': old }).loans[0]!;
    expect(loan.reason).toBe('car');
    expect(loan.reasonLabel).toBeUndefined();
  });

  it('keeps borrowers and lenders in their lanes', () => {
    const { svc } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    expect(() => svc.makePayment('mom', loan.id)).toThrow(/isn’t your request/);
    expect(() => svc.respond('maya', 'nope', { kind: 'decline' })).toThrow(/no longer exists/);
    expect(() => svc.profile('stranger')).toThrow(/people\.csv/);
  });

  it('reset restores the shared starting state when the storage keeps one', () => {
    const shared = loadDataDir();
    const storage = memoryStorage(shared);
    const withReset = { ...storage, reset: () => storage.write(Object.fromEntries(Object.entries(shared).filter(([f]) => f in writeActivity(readDatabase(shared))))) };
    const svc = new FamilyShieldService(withReset);
    svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    expect(storage.files['loans.csv']).not.toBe(shared['loans.csv']);
    svc.reset();
    expect(storage.files['loans.csv']).toBe(shared['loans.csv']);
  });

  it('reset clears activity but keeps setup', () => {
    const { svc, storage } = setup();
    svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    svc.reset();
    expect(storage.files['loans.csv']!.trim().split('\n')).toHaveLength(1);
    expect(svc.people()).toHaveLength(4);
  });
});

describe('the trusted circle', () => {
  const ids = (people: Array<{ id: string }>) => people.map((p) => p.id);

  it('lists the caller’s circle with their nicknames, same as the profile', () => {
    const { svc } = setup();
    expect(svc.circle('alex').map((p) => p.nickname)).toEqual(['Mom', 'Cousin Maya', 'Aunt Lisa']);
    expect(svc.circle('alex')).toEqual(svc.profile('alex').circle);
    expect(svc.circle('maya')).toEqual([]);
  });

  it('adds someone, writes it to circles.csv, and includes them in the next request', () => {
    const { svc, storage } = setup();
    const circle = svc.addCircleMember('mom', 'maya', '  Maya   Lin ');
    expect(circle.at(-1)).toEqual({ id: 'maya', firstName: 'Maya', lastName: 'Lin', nickname: 'Maya Lin' });
    expect(storage.files['circles.csv']).toContain('\nmom,maya,Maya Lin\n');
    const loan = svc.createRequest('mom', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    expect(loan.offers.map((o) => o.memberId)).toEqual(['alex', 'lisa', 'maya']);
  });

  it('adds without a nickname', () => {
    const { svc } = setup();
    expect(svc.addCircleMember('maya', 'lisa').at(-1)).toEqual({ id: 'lisa', firstName: 'Lisa', lastName: 'Park' });
  });

  it('won’t add yourself, someone twice, a stranger, or a very long nickname', () => {
    const { svc } = setup();
    expect(() => svc.addCircleMember('alex', 'alex')).toThrow(/yourself/);
    expect(() => svc.addCircleMember('alex', 'mom')).toThrow(/already in your circle/);
    expect(() => svc.addCircleMember('alex', 'bob')).toThrow(/couldn’t find/);
    expect(() => svc.addCircleMember('maya', 'mom', 'x'.repeat(41))).toThrow(/40 characters/);
    expect(() => svc.addCircleMember('stranger', 'mom')).toThrow(/people\.csv/);
    expect(ids(svc.circle('maya'))).toEqual([]);
  });

  it('renames a member, and a blank nickname clears it', () => {
    const { svc, storage } = setup();
    expect(svc.renameCircleMember('alex', 'lisa', 'Auntie').find((p) => p.id === 'lisa')!.nickname).toBe('Auntie');
    const cleared = svc.renameCircleMember('alex', 'lisa', '   ').find((p) => p.id === 'lisa')!;
    expect(cleared).toEqual({ id: 'lisa', firstName: 'Lisa', lastName: 'Park' });
    expect(storage.files['circles.csv']).toContain('\nalex,lisa,\n');
    expect(ids(svc.circle('alex'))).toEqual(['mom', 'maya', 'lisa']); // order kept
    expect(() => svc.renameCircleMember('alex', 'alex', 'Me')).toThrow(/isn’t in your circle/);
  });

  it('removes a member so future requests don’t go to them', () => {
    const { svc } = setup();
    expect(ids(svc.removeCircleMember('alex', 'lisa'))).toEqual(['mom', 'maya']);
    expect(() => svc.removeCircleMember('alex', 'lisa')).toThrow(/isn’t in your circle/);
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    expect(loan.offers.map((o) => o.memberId)).toEqual(['mom', 'maya']);
  });

  it('withdraws a removed member’s offer on the open request', () => {
    const { svc, advance } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 150_000, months: 10 });
    familyAnswers(svc, loan.id); // Maya offers, Lisa declines, Mom hasn't answered
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.removeCircleMember('alex', 'maya');
    svc.removeCircleMember('alex', 'mom');
    svc.removeCircleMember('alex', 'lisa');
    const offers = svc.myLoan('alex')!.offers.map((o) => `${o.memberId}:${o.status}:${o.accepted}`);
    expect(offers).toEqual(['mom:expired:false', 'maya:expired:false', 'lisa:declined:false']);
    expect(() => svc.respond('mom', loan.id, { kind: 'offer', amount: 100_000 })).toThrow(/already answered/);
    expect(() => svc.signAsBorrower('alex', loan.id)).toThrow(/Accept at least one/);
    expect(svc.incoming('mom')[0]!.offers).toEqual([expect.objectContaining({ memberId: 'mom', status: 'expired' })]);
  });

  it('combines two offers by taking part of each, stores it and moves only what was taken (B5)', () => {
    const { svc, storage } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 150_000, months: 10 });
    svc.respond('maya', loan.id, { kind: 'offer', amount: 100_000 });
    svc.respond('mom', loan.id, { kind: 'offer', amount: 100_000 });
    svc.setOfferTaken('alex', loan.id, 'maya', 75_000);
    svc.setOfferTaken('alex', loan.id, 'mom', 75_000);
    expect(storage.read()['offers.csv']).toMatch(/maya,offered,1000\.00,yes,750\.00/);
    // Maya sees her own offer and how much of it Alex is taking.
    expect(svc.incoming('maya')[0]!.offers).toMatchObject([{ memberId: 'maya', amount: 100_000, accepted: true, taken: 75_000 }]);

    const mayaBefore = svc.account('maya').balance;
    svc.signAsBorrower('alex', loan.id);
    expect(svc.incoming('maya')[0]!.agreements).toMatchObject([{ lenderId: 'maya', principal: 75_000 }]);
    svc.signAsLender('maya', loan.id);
    svc.signAsLender('mom', loan.id);
    expect(svc.myLoan('alex')!.status).toBe('active');
    expect(svc.account('maya').balance).toBe(mayaBefore - 75_000);
  });

  it('still shows a cancelled request to everyone who was asked, so they know what happened', () => {
    const { svc } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 150_000, months: 10 });
    familyAnswers(svc, loan.id); // Maya offers, Lisa declines, Mom hasn't answered
    svc.cancelRequest('alex', loan.id);
    expect(svc.myLoan('alex')).toBeNull();
    for (const who of ['mom', 'maya', 'lisa']) {
      const [seen] = svc.incoming(who);
      expect(seen).toMatchObject({ id: loan.id, status: 'cancelled' });
      expect(seen!.offers.map((o) => o.memberId)).toEqual([who]);
    }
  });

  it('stops a scripted relative from answering once removed', () => {
    const { svc, advance } = setup(SCRIPTED_MAYA);
    svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 150_000, months: 10 });
    svc.removeCircleMember('alex', 'maya');
    advance(5_000);
    expect(svc.myLoan('alex')!.offers.find((o) => o.memberId === 'maya')!.status).toBe('expired');
  });

  it('doesn’t touch a loan the borrower already signed', () => {
    const { svc, advance } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 150_000, months: 10 });
    svc.respond('mom', loan.id, { kind: 'offer', amount: 100_000 });
    svc.setOfferAccepted('alex', loan.id, 'mom', true);
    svc.signAsBorrower('alex', loan.id);
    svc.removeCircleMember('alex', 'mom');
    expect(svc.myLoan('alex')!.agreements.map((a) => a.lenderId)).toEqual(['mom']);
    svc.signAsLender('mom', loan.id);
    advance(1_000);
    expect(svc.myLoan('alex')!.status).toBe('active');
    // Out of the circle, but still a lender on this loan: the borrower still sees who she is.
    expect(ids(svc.profile('alex').circle)).not.toContain('mom');
    expect(svc.profile('alex').people.find((p) => p.id === 'mom')).toMatchObject({ firstName: 'Grace', lastName: 'Chen' });
  });

  it('only changes the caller’s own circle', () => {
    const { svc } = setup();
    svc.removeCircleMember('mom', 'alex');
    expect(ids(svc.circle('alex'))).toEqual(['mom', 'maya', 'lisa']);
    expect(ids(svc.circle('mom'))).toEqual(['lisa']);
  });

  it('rejects hand edits that repeat a member or add the owner', () => {
    const base = loadDataDir();
    expect(() => readDatabase({ ...base, 'circles.csv': base['circles.csv'] + 'alex,mom,Mama\n' })).toThrow(/circles\.csv, line 7, column "member_id".*already/);
    expect(() => readDatabase({ ...base, 'circles.csv': base['circles.csv'] + 'alex,alex,\n' })).toThrow(/own circle/);
  });

  it('reset brings the shared circles back', () => {
    const shared = loadDataDir();
    const storage = memoryStorage(shared);
    const withReset = { ...storage, reset: () => storage.write(Object.fromEntries(Object.entries(shared).filter(([f]) => f in writeActivity(readDatabase(shared))))) };
    const svc = new FamilyShieldService(withReset);
    svc.removeCircleMember('alex', 'mom');
    expect(storage.files['circles.csv']).not.toBe(shared['circles.csv']);
    svc.reset();
    expect(storage.files['circles.csv']).toBe(shared['circles.csv']);
  });
});

describe('adding to a circle by email or phone', () => {
  const ids = (people: Array<{ id: string }>) => people.map((p) => p.id);

  it('reads emails and phones the way people type them', () => {
    expect(parseContact(' Grace.Chen@Example.com ')).toEqual({ kind: 'email', value: 'grace.chen@example.com' });
    expect(parseContact('+1 (607) 555-0102')).toEqual({ kind: 'phone', value: '6075550102' });
    expect(parseContact('607.555.0102')).toEqual({ kind: 'phone', value: '6075550102' });
    expect(parseContact('16075550102')).toEqual({ kind: 'phone', value: '6075550102' });
    expect(parseContact('grace@')).toBeUndefined();
    expect(parseContact('mom')).toBeUndefined();
    // US numbers only: exactly 10 digits, and the area code and exchange can't start with 0 or 1.
    expect(parseContact('555-0102')).toBeUndefined(); // too short
    expect(parseContact('111111111111')).toBeUndefined(); // too long
    expect(parseContact('111 111 1111')).toBeUndefined(); // area code starts with 1
    expect(parseContact('(607) 155-0102')).toBeUndefined(); // exchange starts with 1
    expect(parseContact('+86 138 0013 8000')).toBeUndefined(); // not a US number
    expect(parseContact('607-555-01O2')).toBeUndefined(); // letter O
  });

  it('finds an existing person by email, in any case', () => {
    const { svc, storage } = setup();
    svc.removeCircleMember('alex', 'lisa');
    const circle = svc.addCircleMemberByContact('alex', 'Lisa.Park@EXAMPLE.com', { nickname: 'Aunt Lisa' });
    expect(circle.find((p) => p.id === 'lisa')).toMatchObject({ firstName: 'Lisa', nickname: 'Aunt Lisa' });
    expect(storage.files['new_people.csv']!.trim().split('\n')).toHaveLength(1); // header only: nobody created
  });

  it('finds an existing person by phone, however it is formatted', () => {
    const { svc } = setup();
    expect(ids(svc.addCircleMemberByContact('mom', '607-555-0103'))).toContain('maya');
  });

  it('creates an account for an email nobody has, and it survives a reload', () => {
    const { svc, storage } = setup();
    const circle = svc.addCircleMemberByContact('alex', 'sam.rivera@example.com', { name: 'Sam Rivera', nickname: 'Uncle Sam' });
    const sam = circle.find((p) => p.firstName === 'Sam')!;
    expect(sam).toMatchObject({ lastName: 'Rivera', nickname: 'Uncle Sam' });
    expect(storage.files['new_people.csv']).toContain('sam.rivera@example.com');
    expect(storage.files['new_people.csv']).toContain(',alex,');
    // Same email again: found, not created twice.
    expect(() => svc.addCircleMemberByContact('alex', 'SAM.RIVERA@example.com')).toThrow(/already in your circle/);
    expect(svc.addCircleMemberByContact('mom', 'sam.rivera@example.com').map((p) => p.id)).toContain(sam.id);
    expect(readDatabase(storage.files).people.filter((p) => p.email === 'sam.rivera@example.com')).toHaveLength(1);
    // New people are asked on the next request like anyone else.
    expect(svc.profile('alex').circle.map((p) => p.id)).toContain(sam.id);
  });

  it('names a new account after the email or phone when no name is given', () => {
    const { svc } = setup();
    expect(svc.addCircleMemberByContact('alex', 'jo@example.com').some((p) => p.firstName === 'jo')).toBe(true);
    expect(svc.addCircleMemberByContact('alex', '(212) 555-0199').some((p) => p.firstName === '(212) 555-0199')).toBe(true);
  });

  it('says what is wrong in plain words', () => {
    const { svc } = setup();
    expect(() => svc.addCircleMemberByContact('alex', '  ')).toThrow(/Enter their email or phone/);
    expect(() => svc.addCircleMemberByContact('alex', 'mom')).toThrow(/doesn’t look like an email or a US phone/);
    expect(() => svc.addCircleMemberByContact('alex', 'alex.chen@example.com')).toThrow(/can’t add yourself/);
    expect(() => svc.addCircleMemberByContact('alex', '(607) 555-0102')).toThrow(/already in your circle/);
    expect(() => svc.addCircleMemberByContact('alex', 'new@example.com', { name: 'x'.repeat(61) })).toThrow(/60 characters/);
  });

  it('a failed add creates nothing', () => {
    const { svc, storage } = setup();
    const before = storage.files['new_people.csv'];
    expect(() => svc.addCircleMemberByContact('alex', 'new@example.com', { nickname: 'x'.repeat(41) })).toThrow(/40 characters/);
    expect(storage.files['new_people.csv']).toBe(before);
  });

  it('rejects hand edits that give two people the same email or phone', () => {
    const base = loadDataDir();
    const dup = { ...base, 'people.csv': base['people.csv']!.replace('maya.lin@example.com', 'lisa.park@example.com') };
    expect(() => readDatabase(dup)).toThrow(/same email/);
    const bad = { ...base, 'people.csv': base['people.csv']!.replace('(607) 555-0103', 'call me') };
    expect(() => readDatabase(bad)).toThrow(/people\.csv, line 4, column "phone"/);
  });

  it('reset removes accounts created by adding', () => {
    const shared = loadDataDir();
    const storage = memoryStorage(shared);
    const withReset = { ...storage, reset: () => storage.write(Object.fromEntries(Object.entries(shared).filter(([f]) => f in writeActivity(readDatabase(shared))))) };
    const svc = new FamilyShieldService(withReset);
    svc.addCircleMemberByContact('alex', 'sam.rivera@example.com', { name: 'Sam Rivera' });
    svc.reset();
    expect(readDatabase(storage.files).people.map((p) => p.id)).toEqual(['alex', 'mom', 'maya', 'lisa']);
  });
});

describe('who may start a request', () => {
  it('reads the overdue setting', () => {
    expect(setup().svc.config().rules.overdueGraceDays).toBe(3);
  });

  it('allows one open request at a time, and says so up front', () => {
    const { svc } = setup();
    expect(svc.eligibility('alex')).toMatchObject({ today: '2026-11-05', eligible: true, blocks: [], lending: { allowed: true } });
    svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    expect(svc.eligibility('alex').blocks.map((b) => b.code)).toEqual(['open-loan']);
    expect(() => svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 })).toThrow(/already have an open request/);
  });

  it('rejects an impossible grace period', () => {
    expect(() => setup({ 'settings.csv': 'key,value\noverdue_grace_days,-1\n' }).svc.config()).toThrow(/overdue_grace_days can’t be negative/);
  });
});

describe('customers who aren’t repaying, and the mockup clock', () => {
  /** Alex borrows $500 from Maya, everyone answering by hand, on Nov 5, 2026: payments due Dec 5, Jan 5, … */
  function funded() {
    const t = setup();
    const loan = t.svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    familyAnswers(t.svc, loan.id);
    t.svc.setOfferAccepted('alex', loan.id, 'maya', true);
    t.svc.signAsBorrower('alex', loan.id);
    t.svc.signAsLender('maya', loan.id);
    expect(t.svc.myLoan('alex')!.status).toBe('active');
    return { ...t, loan };
  }

  it('skips ahead, keeps the date in mockup_clock.csv, and goes back to today on reset', () => {
    const { svc, storage } = setup();
    expect(svc.mockupClock()).toEqual({ today: '2026-11-05', daysAhead: 0 });
    expect(svc.skipAhead(31)).toEqual({ today: '2026-12-06', daysAhead: 31 });
    expect(storage.files['mockup_clock.csv']).toBe('days_ahead\n31\n');
    expect(svc.mockupClock().today).toBe('2026-12-06');
    expect(() => svc.skipAhead(0)).toThrow(/between 1 and 366/);
    svc.reset();
    expect(svc.mockupClock()).toEqual({ today: '2026-11-05', daysAhead: 0 });
  });

  it('a skipped month makes the unpaid payment overdue, and paying clears it', () => {
    const { svc, loan } = funded();
    svc.skipAhead(35); // Dec 10: payment 1 (due Dec 5) is 5 days late
    const e = svc.eligibility('alex');
    expect(e.overdue).toMatchObject({ installments: [1], daysLate: 5 });
    expect(e.blocks[0]!.code).toBe('overdue');
    svc.makePayment('alex', loan.id);
    expect(svc.eligibility('alex').overdue).toBeNull();
    // Paid late: recorded as not on time, no on-time points for it
    expect(svc.myLoan('alex')!.schedule[0]!.onTime).toBe(false);
  });

  it('someone behind on their loan can decline but not offer to lend', () => {
    const { svc } = funded();
    svc.skipAhead(35);
    // Mom asks her circle (Alex and Lisa)
    const mine = svc.createRequest('mom', { reason: 'medical', purpose: 'Bill', amount: 50_000, months: 6 });
    expect(svc.eligibility('alex').lending.allowed).toBe(false);
    expect(() => svc.respond('alex', mine.id, { kind: 'offer', amount: 10_000 })).toThrow(/Catch up on your own family loan first/);
    expect(svc.respond('alex', mine.id, { kind: 'decline' }).offers[0]!.status).toBe('declined');
  });

  it('time stamps follow the mockup clock', () => {
    const { svc, loan } = funded();
    svc.skipAhead(40);
    svc.makePayment('alex', loan.id);
    expect(svc.myLoan('alex')!.schedule[0]!.paidAt!.slice(0, 10)).toBe('2026-12-15');
  });
});

describe('the bank dashboard', () => {
  it('follows the family story', () => {
    const { svc, advance } = setup();
    expect(svc.bankDashboard().requests.total).toBe(0);
    // Everyone at the bank is listed, not only people who have borrowed.
    expect(svc.bankDashboard().people.map((p) => p.name)).toEqual(['Alex Chen', 'Grace Chen', 'Lisa Park', 'Maya Lin']);
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    familyAnswers(svc, loan.id);
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.signAsBorrower('alex', loan.id);
    svc.signAsLender('maya', loan.id);
    let d = svc.bankDashboard();
    expect(d.money.funded).toBe(50_000);
    expect(d.loans[0]).toMatchObject({ borrowerName: 'Alex Chen', status: 'active', funded: 50_000 });
    svc.skipAhead(40);
    d = svc.bankDashboard();
    expect(d.asOf).toBe('2026-12-15');
    expect(d.customers.restricted).toBe(1);
    expect(d.overdue).toMatchObject({ loans: 1, amount: 8_751 }); // $525 over 6 months: the first payment carries the extra cent
  });
});

describe('scripted relatives (auto_replies.csv)', () => {
  it('still answer, sign and approve pauses when rows are added', () => {
    const { svc, advance } = setup(SCRIPTED_MAYA);
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    advance(5_000); // Maya (2.5s) offers, Lisa (4.5s) declines
    expect(svc.myLoan('alex')!.offers.map((o) => `${o.memberId}:${o.status}`)).toEqual(['mom:pending', 'maya:offered', 'lisa:declined']);
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.signAsBorrower('alex', loan.id);
    advance(2_000); // Maya signs on her own
    expect(svc.myLoan('alex')!.status).toBe('active');
    svc.requestPause('alex', loan.id);
    advance(2_000); // and approves the pause
    expect(svc.myLoan('alex')!.pause!.status).toBe('approved');
  });
});

describe('restructuring an active loan (D1)', () => {
  /** Mom lends $600 and Maya $400 over 6 months; both signed. */
  function active(overrides: CsvFiles = {}) {
    const env = setup(overrides);
    const { svc } = env;
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 6 });
    svc.respond('mom', loan.id, { kind: 'offer', amount: 60_000 });
    svc.respond('maya', loan.id, { kind: 'offer', amount: 40_000 });
    svc.setOfferAccepted('alex', loan.id, 'mom', true);
    svc.setOfferAccepted('alex', loan.id, 'maya', true);
    svc.signAsBorrower('alex', loan.id);
    svc.signAsLender('mom', loan.id);
    svc.signAsLender('maya', loan.id);
    return { ...env, loanId: loan.id };
  }

  it('reads its options and limits from settings.csv', () => {
    const { svc, storage } = setup();
    expect(svc.config().rules).toMatchObject({ restructureOptions: ['term', 'monthly'], maxRestructures: 1, restructureMaxExtraMonths: 6, restructureMinPayment: 2_500 });
    storage.files['settings.csv'] = storage.files['settings.csv']!.replace('restructure_options,term|monthly,', 'restructure_options,,').replace('restructure_min_payment,25,', 'restructure_min_payment,40,');
    expect(svc.config().rules).toMatchObject({ restructureOptions: [], restructureMinPayment: 4_000 });
    storage.files['settings.csv'] = storage.files['settings.csv']!.replace('restructure_options,,', 'restructure_options,shorter,');
    expect(() => svc.config()).toThrow(/isn’t an option/);
  });

  it('asks every lender privately and rebuilds the schedule when all approve', () => {
    const { svc, storage, loanId } = active();
    const proposed = svc.proposeRestructure('alex', loanId, { kind: 'monthly', monthly: 10_000 }); // $1,050 at $100 → 11 payments
    expect(proposed.restructure).toMatchObject({ status: 'pending', kind: 'monthly', monthly: 10_000, months: 11, fromMonths: 6 });
    expect(storage.files['restructures.csv']).toContain(`${loanId},pending,monthly,11,100.00,6,`);

    // Each lender sees only their own answer, and not the borrower's whole monthly payment.
    const forMom = svc.incoming('mom')[0]!;
    expect(forMom.restructure).toMatchObject({ status: 'pending', months: 11, approvals: { mom: null } });
    expect(Object.keys(forMom.restructure!.approvals)).toEqual(['mom']);
    expect(forMom.restructure!.monthly).toBeUndefined();

    svc.respondToRestructure('mom', loanId, true);
    expect(svc.incoming('maya')[0]!.restructure!.approvals).toEqual({ maya: null });
    expect(() => svc.respondToRestructure('lisa', loanId, true)).toThrow(/not a lender/); // asked, but never lent
    const forMaya = svc.respondToRestructure('maya', loanId, true);
    expect(forMaya.schedule).toHaveLength(11);
    expect(forMaya.schedule.reduce((t, i) => t + i.amount, 0)).toBe(40_000); // Maya's own share, to the cent

    const loan = svc.myLoan('alex')!;
    expect(loan).toMatchObject({ months: 11, restructuresUsed: 1, restructure: { status: 'approved' } });
    expect(loan.schedule.reduce((t, i) => t + i.amount, 0)).toBe(105_000);
    // And it all survives a round trip through the CSV files.
    expect(readDatabase(storage.files).loans[0]).toEqual(loan);
    expect(storage.files['restructure_answers.csv']).toContain(`${loanId},maya,yes`);
  });

  it('lets the borrower cancel, and refuses what the settings don’t allow', () => {
    const { svc, storage, loanId } = active();
    expect(() => svc.proposeRestructure('mom', loanId, { kind: 'term', months: 8 })).toThrow();
    svc.proposeRestructure('alex', loanId, { kind: 'term', months: 8 });
    expect(svc.cancelRestructure('alex', loanId).restructure).toBeNull();
    storage.files['settings.csv'] = storage.files['settings.csv']!.replace('max_restructures,1,', 'max_restructures,0,');
    expect(() => svc.proposeRestructure('alex', loanId, { kind: 'term', months: 8 })).toThrow(/isn’t offered/);
  });

  it('scripted relatives approve a new plan too', () => {
    const { svc, advance, loanId } = active({
      'auto_replies.csv':
        'member_id,reply_after_seconds,reply,offer_amount,note,auto_sign,auto_approve_pause,auto_approve_restructure\nmom,60,offer,600,,yes,yes,yes\nmaya,60,offer,400,,yes,yes,\n',
    });
    svc.proposeRestructure('alex', loanId, { kind: 'term', months: 9 });
    advance(2_000); // Mom (yes) and Maya (blank = same as auto_approve_pause) approve
    expect(svc.myLoan('alex')!).toMatchObject({ months: 9, restructure: { status: 'approved' } });
  });
});

describe('partner rewards for lenders', () => {
  it('shows a lender the family code once the borrower claims an offer', () => {
    const { svc } = setup();
    const loan = svc.createRequest('alex', { reason: 'car', purpose: 'x', amount: 100_000, months: 3 });
    svc.respond('mom', loan.id, { kind: 'offer', amount: 100_000 });
    svc.setOfferAccepted('alex', loan.id, 'mom', true);
    svc.signAsBorrower('alex', loan.id);
    svc.signAsLender('mom', loan.id);
    for (let k = 0; k < 3; k++) svc.makePayment('alex', loan.id);
    const claimed = svc.claimReward('alex', loan.id, 'dinner');
    const code = claimed.claimedRewards['dinner']!;
    expect(code).toMatch(/^FS-/);
    // Mom helped, so she sees the same code; only Alex can claim.
    expect(svc.incoming('mom')[0]!.claimedRewards).toEqual({ dinner: code });
    expect(() => svc.claimReward('mom', loan.id, 'trip')).toThrow();
  });
});
