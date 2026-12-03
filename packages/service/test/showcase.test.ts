import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FamilyShieldService, readDatabase } from '../src';
import type { CsvFiles, CsvStorage } from '../src';

// The normal data/ and the live showcase's overlay in data/showcase/.
const DATA_DIR = resolve(process.cwd(), '../../data');
const SHOWCASE_DIR = resolve(DATA_DIR, 'showcase');

function load(dir: string): CsvFiles {
  return Object.fromEntries(
    readdirSync(dir)
      .filter((f) => f.endsWith('.csv'))
      .map((f) => [f, readFileSync(resolve(dir, f), 'utf8')]),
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

/** A service the way the live server sees it: data/ with data/showcase/ on top. */
function showcase() {
  const storage = memoryStorage({ ...load(DATA_DIR), ...load(SHOWCASE_DIR) });
  const svc = new FamilyShieldService(storage, { now: () => new Date('2026-12-03T15:00:00.000Z'), random: () => 0.5 });
  return { svc, storage };
}

describe('showcase sign-up', () => {
  it('is closed in the normal mockup', () => {
    const svc = new FamilyShieldService(memoryStorage(load(DATA_DIR)));
    expect(() => svc.register('(212) 555-0199', 'Sam')).toThrow(/Sign-up isn’t open/);
    expect(() => svc.login('(607) 555-0101')).toThrow(/Sign-up isn’t open/);
  });

  it('starts with nobody, and gives new people $50,000', () => {
    const { svc } = showcase();
    expect(svc.people()).toEqual([]);
    const sam = svc.register(' (212) 555-0199 ', '  Sam  ');
    expect(sam).toMatchObject({ nickname: 'Sam', phone: '2125550199' });
    expect(svc.account(sam.id).balance).toBe(5_000_000);
    expect(svc.profile(sam.id).me.firstName).toBe('Sam');
    expect(svc.profile(sam.id).account.label).toBe('Everyday Checking ••0199');
  });

  it('refuses a phone number that is already registered, however it is typed', () => {
    const { svc } = showcase();
    svc.register('212-555-0199', 'Sam');
    expect(() => svc.register('+1 (212) 555 0199', 'Someone else')).toThrow(/already registered/);
  });

  it('checks the phone number and the nickname', () => {
    const { svc } = showcase();
    expect(() => svc.register('12345', 'Sam')).toThrow(/US phone number/);
    expect(() => svc.register('', 'Sam')).toThrow(/Enter your phone/);
    expect(() => svc.register('212-555-0199', '   ')).toThrow(/Enter a nickname/);
    expect(() => svc.register('212-555-0199', 'x'.repeat(41))).toThrow(/40 characters/);
  });

  it('logs back in with the phone number alone', () => {
    const { svc } = showcase();
    const sam = svc.register('212-555-0199', 'Sam');
    expect(svc.login('+1 212.555.0199')).toEqual(sam);
    expect(() => svc.login('212-555-0100')).toThrow(/Sign up first/);
  });

  it('keeps registered people in registered_people.csv', () => {
    const { svc, storage } = showcase();
    const sam = svc.register('212-555-0199', 'Sam, "the lender"');
    expect(storage.files['registered_people.csv']).toContain('2125550199');
    const db = readDatabase(storage.files);
    expect(db.people.find((p) => p.id === sam.id)).toMatchObject({ firstName: 'Sam, "the lender"', phone: '2125550199', openingBalance: 5_000_000 });
    expect(new FamilyShieldService(storage).login('2125550199').id).toBe(sam.id);
  });
});

describe('showcase circles', () => {
  it('only adds phone numbers that have signed up', () => {
    const { svc } = showcase();
    const sam = svc.register('212-555-0199', 'Sam');
    expect(() => svc.addCircleMemberByContact(sam.id, '(212) 555-0100')).toThrow(/Nobody has signed up with that number/);
    expect(svc.people()).toHaveLength(1); // no placeholder account was made
    const kim = svc.register('212-555-0100', 'Kim');
    expect(svc.addCircleMemberByContact(sam.id, '(212) 555-0100', { nickname: 'Sis' })).toEqual([
      { id: kim.id, firstName: 'Kim', lastName: '', nickname: 'Sis' },
    ]);
  });

  it('tells the app to add people by phone number only', () => {
    expect(showcase().svc.config().circleByPhone).toBe(true);
    expect(new FamilyShieldService(memoryStorage(load(DATA_DIR))).config().circleByPhone).toBeUndefined();
  });

  it('still creates an account for an unknown contact in the normal mockup', () => {
    const svc = new FamilyShieldService(memoryStorage(load(DATA_DIR)));
    const circle = svc.addCircleMemberByContact('alex', '(212) 555-0100', { name: 'Kim Lee' });
    expect(circle.some((p) => p.firstName === 'Kim')).toBe(true);
  });

  it('lets everyone borrow and lend: a whole loan between two people who signed up', () => {
    const { svc } = showcase();
    const sam = svc.register('212-555-0199', 'Sam');
    const kim = svc.register('212-555-0100', 'Kim');
    svc.addCircleMemberByContact(sam.id, '212-555-0100');
    svc.addCircleMemberByContact(kim.id, '212-555-0199'); // Kim can borrow from Sam too

    const loan = svc.createRequest(sam.id, { reason: 'car', purpose: 'Car broke down', amount: 100_000, months: 6 });
    expect(svc.incoming(kim.id).map((l) => l.id)).toEqual([loan.id]);
    svc.respond(kim.id, loan.id, { kind: 'offer', amount: 100_000 });
    svc.setOfferAccepted(sam.id, loan.id, kim.id, true);
    svc.signAsBorrower(sam.id, loan.id);
    svc.signAsLender(kim.id, loan.id);
    expect(svc.myLoan(sam.id)?.status).toBe('active');
    expect(svc.account(sam.id).balance).toBe(5_000_000 + 100_000);
    expect(svc.account(kim.id).balance).toBe(5_000_000 - 100_000);

    svc.makePayment(sam.id, loan.id);
    expect(svc.myLoan(sam.id)?.schedule[0]?.paidAt).toBeTruthy();

    // Kim's own request goes to Sam.
    const hers = svc.createRequest(kim.id, { reason: 'medical', purpose: 'Dentist', amount: 50_000, months: 6 });
    expect(svc.incoming(sam.id).map((l) => l.id)).toContain(hers.id);
    expect(svc.bankDashboard().customers.borrowers).toBe(2);
  });
});
