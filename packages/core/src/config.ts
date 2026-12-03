import type { Cents } from './money';

/**
 * The business rules. In the mockup they come from
 * data/settings.csv, so they can be tuned without touching code; these
 * defaults match the FamilyShield deck and are used when nothing else is given.
 */
export interface Rules {
  /** One-time service fee charged to the borrower, added to what they repay. */
  feeRate: number;
  /** Request limits, in cents. Any whole-dollar amount in between is allowed. */
  amountMin: Cents;
  amountMax: Cents;
  /** How far the request screen's − and + buttons move the amount. Not a rule: borrowers can type any amount. */
  amountStep: Cents;
  /** Shortest and longest repayment term, in months. Any whole number of months in between is allowed. */
  termMin: number;
  termMax: number;
  /** Suggested terms shown as one-tap choices on the request screen, in months (each between termMin and termMax). */
  terms: number[];
  /** Where the request screen starts: amount in cents, term in months. */
  defaultAmount: Cents;
  defaultTerm: number;
  /** Quick-pick amounts a lender sees when making an offer, in cents. */
  offerAmounts: Cents[];
  /** How many one-month pauses a borrower may ask for over a loan's life. */
  maxPauses: number;
  /**
   * Restructuring an active loan (D1). Which kinds of change a borrower may propose:
   * 'term' (a different number of remaining payments) and/or 'monthly' (a target
   * monthly payment). An empty list turns restructuring off.
   */
  restructureOptions: Array<'term' | 'monthly'>;
  /** How many approved restructurings a loan may have over its life. 0 turns it off. */
  maxRestructures: number;
  /** How many payments a new plan may add to those left. */
  restructureMaxExtraMonths: number;
  /** The smallest monthly payment a new plan may have, in cents. */
  restructureMinPayment: Cents;
  /**
   * Link behind the "Join the pilot" button on both homes (e.g. the waitlist
   * form, or a short link that counts clicks). Blank hides the button.
   */
  pilotSignupUrl?: string;
  /** Days after a due date before an unpaid installment counts as overdue (see overdue.ts). */
  overdueGraceDays: number;
  /** Family points. Points belong to the whole circle on a loan, not one person. */
  points: {
    /** Per family member who funds the loan, awarded when the loan goes live. */
    help: number;
    /** Per installment paid on or before its due date. */
    onTime: number;
    /** Bonus when the loan is fully repaid. */
    complete: number;
  };
}

export const DEFAULT_RULES: Rules = {
  feeRate: 0.05,
  amountMin: 50_000, // $500
  amountMax: 500_000, // $5,000
  amountStep: 25_000, // $250
  termMin: 3,
  termMax: 24,
  terms: [6, 10, 12],
  defaultAmount: 150_000, // $1,500
  defaultTerm: 10,
  offerAmounts: [25_000, 50_000, 100_000], // $250, $500, $1,000
  maxPauses: 1,
  restructureOptions: ['term', 'monthly'],
  maxRestructures: 1,
  restructureMaxExtraMonths: 6,
  restructureMinPayment: 2_500, // $25
  overdueGraceDays: 0,
  points: { help: 100, onTime: 80, complete: 200 },
};

export function feeFor(principal: Cents, rules: Rules = DEFAULT_RULES): Cents {
  return Math.round(principal * rules.feeRate);
}

/** "5%" style label for UI copy. */
export function feeLabel(rules: Rules = DEFAULT_RULES): string {
  return `${+(rules.feeRate * 100).toFixed(2)}%`;
}
