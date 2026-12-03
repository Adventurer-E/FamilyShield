# FamilyShield service API (v1)

This is the contract `HttpApi` (`packages/sdk/src/api/http.ts`) expects.
`packages/server` implements it for the mockup, on top of the CSV
files in `data/`; a production service would implement the same contract on a
real database.

- Base URL: `https://api.familyshield.example/v1`
- Auth: `Authorization: Bearer <short-lived customer token>` on every call
  (see [INTEGRATION.md](INTEGRATION.md#1-authentication)). In the functional
  mockup the token is simply a person’s `id` from `data/people.csv`, e.g.
  `Bearer alex`.
- Bodies: JSON. Money is **integer cents**. Dates are ISO strings.
- Every `POST` that changes a loan returns the updated `LoanCase`, redacted
  for the caller.

## Types

`LoanCase`, `Offer`, `Agreement`, `Installment`, `PauseRequest` and `RestructureRequest` are defined
in `packages/core/src/types.ts`. `Profile` is defined in
`packages/sdk/src/api/types.ts`.

## Errors

```json
{ "error": { "code": "INVALID_STATE", "message": "This request has already been signed." } }
```

| Code | HTTP | Meaning |
| --- | --- | --- |
| `INVALID_INPUT` | 400 | A value is out of range (amount, term, note length…) |
| `FORBIDDEN` | 403 | The caller isn’t the borrower or a lender on this loan |
| `NOT_FOUND` | 404 | No such loan, member or reward |
| `INVALID_STATE` | 409 | The action doesn’t fit the loan’s current status |
| `LIMIT_REACHED` | 409 | E.g. the pause, or the allowed plan changes, were already used |
| `NOT_ELIGIBLE` | 403 | The caller may not do this right now, e.g. offer to lend while their own loan is overdue (see `GET /me/eligibility`) |

`message` is written for end users; the SDK shows it as is.

## Endpoints

### Reading

| Method & path | Returns | Notes |
| --- | --- | --- |
| `GET /config` | `AppConfig` | `{ rules, reasons, rewards }`: the fee, limits (`amountMin`, `amountMax`, `termMin`, `termMax`), suggested terms (`terms`), request defaults (`defaultAmount`, `defaultTerm`), lender quick-pick amounts (`offerAmounts`), points, the request reasons with their pre-filled descriptions, and the reward catalog in force (from `settings.csv`, `reasons.csv` and `rewards.csv` in the mockup). No auth needed |
| `GET /me` | `Profile` | The caller, their circle, the people they may see, and their linked account |
| `GET /me/loan` | `LoanCase \| null` | The caller’s latest loan as borrower (excluding cancelled) |
| `GET /me/incoming` | `LoanCase[]` | Requests the caller was asked on, **redacted** for a lender, newest first. Cancelled requests are included, so lenders can see what happened. See “The lender home” below |
| `GET /me/eligibility` | `Eligibility` | What the caller may do now: `{ today, eligible, blocks: [{ code, message }], overdue, lending }`. See “Who may start a request” below |

### Trusted circle

Each person manages their own circle. Every call returns the caller’s circle
as it now stands: `Person[]`, the same shape as `Profile.circle`
(`{ id, firstName, lastName, nickname? }`).

| Method & path | Body | Notes |
| --- | --- | --- |
| `GET /me/circle` | — | The caller’s circle, in the order members were added |
| `POST /me/circle` | `{ contact, nickname?, name? }` | Add someone by the **email or phone** they bank with (`contact`; a US phone number, 10 digits; case, spaces and phone punctuation don't matter). If nobody has it yet, a new FamilyShield account is created for it (in `new_people.csv`), named `name` if given. Fails with `INVALID_INPUT` for an empty or unreadable contact, yourself, someone already in the circle, or a nickname/name that's too long. *Short-term:* later the new person gets an invitation link, and eventually is only added after verifying their bank account |
| `POST /me/circle/:memberId/nickname` | `{ nickname }` | Rename how the caller refers to a member. A blank nickname clears it |
| `POST /me/circle/:memberId/remove` | — | Take a member out of the circle |

Rules:

- Nicknames are trimmed, inner spaces are collapsed, and they may be up to 40
  characters.
- A request goes to whoever is in the borrower’s circle **when it is created**.
  Adding someone later doesn’t add them to a request that is already open.
- Removing someone withdraws their offer on the caller’s request that is still
  `collecting`: an unanswered or made offer becomes `expired` and
  un-accepted, so it can’t be accepted or signed. A decline stays a decline.
  Once the borrower has signed, the agreements stand and the loan is
  unchanged (`withdrawMember` in `packages/core/src/loan.ts`).
- Removing someone only changes the caller’s circle, never theirs.

### Borrower actions

| Method & path | Body | Core function |
| --- | --- | --- |
| `POST /loans` | `{ reason, reasonLabel?, purpose, amount, months }`: `amount` is any whole-dollar amount in cents within the limits, `months` any whole number within `termMin`–`termMax`, and `reasonLabel` (up to 40 characters) is required when `reason` is `custom` | `createLoanCase`; fails with `NOT_ELIGIBLE` if the caller may not start a request (below) |
| `POST /loans/:id/cancel` | — | `cancelRequest` |
| `POST /loans/:id/offers/:memberId/acceptance` | `{ amount }` or `{ accepted: boolean }` | `setOfferTaken`: take `amount` cents of that offer (0 = not taking it). `{ accepted }` takes all or none of it (`setOfferAccepted`). See “Taking part of an offer” below |
| `POST /loans/:id/sign` | — | `signAsBorrower` |
| `POST /loans/:id/payments` | — | `recordPayment`: collects the next installment via the bank |
| `POST /loans/:id/pause` | — | `requestPause` |
| `POST /loans/:id/pause/cancel` | — | `cancelPause` |
| `POST /loans/:id/restructure` | `{ kind: 'term', months }` or `{ kind: 'monthly', monthly }` (cents) | `proposeRestructure`: a new plan for what's left. See “Restructuring an active loan” below |
| `POST /loans/:id/restructure/cancel` | — | `cancelRestructure` |
| `POST /loans/:id/rewards/:rewardId/claim` | — | `claimReward`: the service gets a code from the partner |

#### Taking part of an offer

The borrower chooses how much to take from each offer, so offers that add up
to more than the request can be combined: on a $1,500 request with two $1,000
offers, Alex can take $750 from each. Each amount is in whole dollars and at
most that offer, and everything taken is at most the request; otherwise the
call fails with `INVALID_INPUT`. The amount is stored on the offer as `taken`
(read it with `takenFrom(offer)`: 0 unless accepted, and the whole offer when
`taken` is missing). `acceptedTotal`, the agreements, the fee and the schedule
all use it, so the lender signs for the amount taken. No money moves before
everyone signs, so nothing needs to be returned. The lender sees what was
taken on their own offer (`taken`) and, after the borrower signs, on their
agreement (`principal` is less than their offer's `amount`).

#### Restructuring an active loan

`packages/core/src/restructure.ts` (D1). Beyond the one-month pause, the
borrower can propose a new plan for what is still owed: a number of remaining
payments (`kind: 'term'`), or the most they can pay each month (`kind:
'monthly'`, turned into the fewest payments that keep every payment at or
under it). Every lender must approve (`POST /loans/:id/restructure/responses`);
any decline ends the proposal and the schedule stays as it was. On the last
approval, `restructuredSchedule` rebuilds the unpaid installments: paid ones
stay, and what each lender and the fee are still owed is spread evenly over the
new payments, with leftover cents on the earliest ones, so everyone is repaid
exactly to the cent. The plan starts on the next due date, or a month after
approval if that date has passed. `loan.months` becomes the new total number of
installments; nothing is added to what the borrower owes.

`loan.restructure` holds the latest proposal (`status`, `kind`, `months`,
`monthly`, `fromMonths`, `requestedAt`, `decidedAt`, `approvals`), and
`loan.restructuresUsed` counts approved ones. A pause and a new plan can't be
pending at the same time. A payment while a plan is pending keeps it; the plan
is built from what's left when it's approved.

| Limit | Setting (`settings.csv`) | Default |
| --- | --- | --- |
| Which kinds are offered | `restructure_options` (`term`, `monthly`; blank = off) | `term\|monthly` |
| Approved changes per loan | `max_restructures` (0 = off) | `1` |
| Payments a plan may add | `restructure_max_extra_months` | `6` |
| Smallest monthly payment | `restructure_min_payment` | `$25` |

Anything outside these fails with `INVALID_INPUT` (or `LIMIT_REACHED` when the
allowed changes are used up). For screens: `restructureBlocker` says why the
borrower can't propose now, `restructureLimits` gives the allowed range, and
`previewRestructure` shows the new plan. They also work on a lender's redacted
loan, where every amount is the lender's own share.

#### Who may start a request

`checkEligibility` in `packages/core/src/eligibility.ts`. Each rule that blocks
the caller is one entry in `blocks`, most important first; `POST /loans`
refuses with the first one's message.

| `code` | Blocks when | Setting (`settings.csv`) |
| --- | --- | --- |
| `overdue` | A payment on their own loan is overdue (below) | `overdue_grace_days` |
| `open-loan` | The caller already has a request or loan that isn't repaid or cancelled (one at a time, as before) | — |

`Eligibility` also carries `today` (the bank's date), `overdue` and `lending`.

#### Customers who aren't repaying

`overdueOf` in `packages/core/src/overdue.ts`. An installment is **overdue**
when it is still unpaid more than `overdue_grace_days` days after its due
date. `Eligibility.overdue` is then `{ installments, amount, since, daysLate }`
(what it takes to catch up), and while it lasts:

- the customer can't start a request (`overdue` block, above);
- they can't **offer** to lend: `Eligibility.lending` is
  `{ allowed: false, message }` and `POST /loans/:id/responses` with
  `kind: 'offer'` fails with `NOT_ELIGIBLE`. Declining is always allowed.

Paying clears it: each payment goes to the oldest unpaid installment.

### Lender actions

| Method & path | Body | Core function |
| --- | --- | --- |
| `POST /loans/:id/responses` | `{ kind: 'offer', amount, note? }` or `{ kind: 'decline', note? }` | `respondToRequest` |
| `POST /loans/:id/lender-signature` | — | `signAsLender`; the last signature triggers funding |
| `POST /loans/:id/pause/responses` | `{ approve: boolean }` | `respondToPause` |
| `POST /loans/:id/restructure/responses` | `{ approve: boolean }` | `respondToRestructure`; the last approval rebuilds the schedule |

#### The lender home

`lenderHome(incoming, lenderId, today, rules)` in `packages/core/src/lender.ts`
sorts `GET /me/incoming` into the three sections of the lender home. It works
on redacted loans, so every amount is the lender's own share:

- `requests`: open requests waiting for the lender's answer;
- `offers`: answers that never became an agreement, each with a `state`:
  `waiting`, `accepted`, `not-taken`, `declined`, `closed` (the request closed
  before they answered) or `cancelled` (the borrower cancelled it);
- `agreements`: each with a `state` (`to-sign`, `signed`, `repaying`, `late`,
  `repaid`), `lent`, `received`, `outstanding`, `progress`, `next` (their share
  of the next installment) and `late` (their overdue share, using `overdueOf`).
  Ones that need the lender come first;
- `totals`: lent and received across agreements where the money has moved.

`lenderAction(loan, lenderId)` says what a lender must do on a loan:
`'reply'`, `'sign'`, `'pause'` (approve or decline a pause), `'restructure'`
(approve or decline a new plan) or `null`. The
"needs your answer" pills and the dot on the borrower / lender switch both use it.

### Bank staff

For the partner bank's staff, not customers. In production these sit behind
the bank's own staff sign-in and are never reachable with a customer token;
the mockup has no staff sign-in.

| Method & path | Returns | Notes |
| --- | --- | --- |
| `GET /bank/dashboard` | `BankDashboard` | Activity and risk figures across every loan, as of the bank's date (`bankDashboard` in `packages/core/src/dashboard.ts`): `customers` (borrowers, lenders, restricted), `requests` (total and by status), `money` (requested, funded, repaid to lenders, outstanding, fees collected and contracted), `payments` (made, on time, late, on-time rate), `overdue` (loans, amount to catch up, principal at risk), `loans`: one row per request that wasn't cancelled, overdue first, and `people`: **every** customer (circle size, their latest request or loan and what's left to repay, what they lent and are still owed, overdue), restricted first. Amounts in cents |

The bank sees its customers' names, amounts, status and payment history, but
not what a request was for or the notes family members wrote to each other.

### Mockup only

These stand in for the bank’s own systems and are **not** part of the production contract.

| Method & path | Returns | Notes |
| --- | --- | --- |
| `GET /mockup/people` | `MockupPerson[]` | Everyone in `people.csv`, for the “Viewing as” menu |
| `GET /mockup/accounts/:userId` | `AccountSummary` | `{ balance, transactions, exampleTransactions }`: the opening balance plus `transactions.csv`, and the everyday bank activity from `example_transactions.csv` (display only, not counted in the balance) |
| `GET /mockup/clock` | `MockupClock` | `{ today, daysAhead }`: the date the mockup is on |
| `POST /mockup/clock/skip` | `MockupClock` | Body `{ days }` (1–366). Moves the mockup's calendar forward so due dates pass and unpaid payments become overdue. Kept in `mockup_clock.csv` |
| `POST /mockup/reset` | `204` | Puts every activity table, circles included, back to the shared starting state (setup tables untouched); the calendar goes back to today |

If a CSV can’t be read, every call returns `500` with
`{ "error": { "code": "DATA_ERROR", "message": "people.csv, line 3, column \"opening_balance\": …" } }`.

### Try it with curl

```bash
npm run dev:server
curl localhost:8787/v1/config
curl -H 'Authorization: Bearer alex' localhost:8787/v1/me
curl -X POST -H 'Authorization: Bearer maya' -H 'Content-Type: application/json' \
     -d '{"contact":"lisa.park@example.com","nickname":"Aunt Lisa"}' localhost:8787/v1/me/circle
curl -X POST -H 'Authorization: Bearer alex' -H 'Content-Type: application/json' \
     -d '{"reason":"car","purpose":"Car repair","amount":150000,"months":10}' localhost:8787/v1/loans
cat data/loans.csv
```

## Server responsibilities beyond the core rules

- **Idempotency:** accept an `Idempotency-Key` header on every `POST`. Payments
  and signatures must never apply twice.
- **Transactions:** load the loan, apply the core function, and persist with an
  optimistic version check, all in one transaction.
- **Money movement:** on funding and on each payment, instruct the bank’s
  ledger (see ARCHITECTURE.md) and record the bank’s confirmation before
  marking the step done.
- **Redaction:** never return another member’s offer, agreement, payout, pause answer or new-plan answer to a lender.
  A lender also doesn't see a new plan's `monthly` target, since it is the borrower's whole payment.
- **Audit log:** append-only record of every state change, with actor and timestamp.
- **Notifications:** notify circle members on new requests, lenders on
  signatures, pauses and new plans, and borrowers before each due date.
- **Change feed:** `HttpApi` polls every 5 seconds by default. A push channel
  (SSE or WebSocket) can replace polling later without changing the UI.
