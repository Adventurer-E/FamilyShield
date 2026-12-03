import type { Cents } from './money';
import type { IsoDate, IsoTimestamp } from './dates';

export type PersonId = string;

export interface Person {
  id: PersonId;
  firstName: string;
  lastName: string;
  /** How the signed-in user refers to this person, e.g. "Mom". Optional. */
  nickname?: string;
}

/** A preset reason from reasons.csv, or 'custom' when the borrower wrote their own (see LoanCase.reasonLabel). */
export type Reason = 'car' | 'medical' | 'job' | 'other' | 'custom';

export type OfferStatus = 'pending' | 'offered' | 'declined' | 'expired';

/** One per circle member asked. Only the borrower sees every offer. */
export interface Offer {
  memberId: PersonId;
  status: OfferStatus;
  amount: Cents;
  note?: string;
  accepted: boolean;
  /**
   * How much of this offer the borrower takes, when `accepted` (B5): at most `amount`.
   * Missing means the whole offer. Use `takenFrom(offer)` rather than reading it directly.
   */
  taken?: Cents;
  respondedAt?: IsoTimestamp;
}

/** One plain-language agreement per lender, visible only to that pair. */
export interface Agreement {
  lenderId: PersonId;
  principal: Cents;
  /** Interest is 0% by default; kept explicit for future products. */
  interestRate: number;
  fee: Cents;
  /** principal + fee */
  total: Cents;
  borrowerSignedAt?: IsoTimestamp;
  lenderSignedAt?: IsoTimestamp;
}

export interface InstallmentPart {
  /** A lender's id, or 'fee' for the FamilyShield service fee. */
  to: PersonId | 'fee';
  amount: Cents;
}

export interface Installment {
  index: number;
  dueDate: IsoDate;
  amount: Cents;
  parts: InstallmentPart[];
  paidAt?: IsoTimestamp;
  onTime?: boolean;
}

export type PauseStatus = 'pending' | 'approved' | 'declined';

export interface PauseRequest {
  status: PauseStatus;
  requestedAt: IsoTimestamp;
  /** lenderId → true (approved), false (declined), null (not answered yet) */
  approvals: Record<PersonId, boolean | null>;
}

/**
 * Restructuring (D1): the borrower proposes a new plan for what is still owed on an
 * active loan, either a different number of remaining payments ('term') or a target
 * monthly payment ('monthly'). Like a pause, every lender must approve.
 */
export type RestructureKind = 'term' | 'monthly';

export interface RestructureRequest {
  status: PauseStatus;
  kind: RestructureKind;
  /** How many payments are left under the new plan. */
  months: number;
  /** For 'monthly': the most the borrower wants to pay each month. */
  monthly?: Cents;
  /** How many payments were left when it was proposed. */
  fromMonths: number;
  requestedAt: IsoTimestamp;
  /** When the last answer came in (approved or declined). */
  decidedAt?: IsoTimestamp;
  /** lenderId → true (approved), false (declined), null (not answered yet) */
  approvals: Record<PersonId, boolean | null>;
}

export interface PointsEntry {
  at: IsoTimestamp;
  points: number;
  reason: 'help' | 'on-time' | 'complete';
  label: string;
}

/**
 * collecting → (borrower signs) → signing → (all lenders sign) → active
 *            → (last installment) → repaid
 * A request may also be cancelled while collecting.
 */
export type LoanStatus = 'collecting' | 'signing' | 'active' | 'repaid' | 'cancelled';

export interface LoanCase {
  id: string;
  borrowerId: PersonId;
  reason: Reason;
  /** The borrower's own words for what happened, only when reason is 'custom'. */
  reasonLabel?: string;
  purpose: string;
  amount: Cents;
  months: number;
  status: LoanStatus;
  createdAt: IsoTimestamp;
  offers: Offer[];
  agreements: Agreement[];
  schedule: Installment[];
  fundedAt?: IsoTimestamp;
  repaidAt?: IsoTimestamp;
  points: number;
  pointsLog: PointsEntry[];
  pause: PauseRequest | null;
  pausesUsed: number;
  /** The latest restructuring proposal (D1), whatever its outcome, or null. */
  restructure: RestructureRequest | null;
  /** Approved restructurings so far. */
  restructuresUsed: number;
  /** rewardId → claim code */
  claimedRewards: Record<string, string>;
}
