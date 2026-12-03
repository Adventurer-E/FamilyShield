# The CSV "fake database"

FamilyShield's mockup has no real database server. Every number it
shows comes from CSV files. Open any of them in Excel, Google Sheets, Numbers or
a text editor.

## Two layers: shared state and your working copy

| Folder | In git? | What's in it | Who changes it |
| --- | --- | --- | --- |
| `data/` (this folder) | **Committed** | Setup tables, plus the **starting state** of the activity tables | You, on purpose, reviewed in pull requests like code |
| `data/local/` | **Ignored** | Your **working copy** of the activity tables | The app, every time you click something |

The first time the server starts, it copies the activity tables from `data/` to
`data/local/`. After that, everything you do in the app is written to
`data/local/` only. Testing on your branch never changes `data/`, so different
developers and branches don't conflict over test data.

| Command | What it does |
| --- | --- |
| `npm run data:reset` (or **Reset** in the top bar) | Throw away your working copy and start again from `data/` |
| `npm run data:status` | List the activity files where your copy differs from `data/` |
| `npm run data:save` | Copy your working copy into `data/`, then review with `git diff data/` and commit. Use this to share a scenario (e.g. "a loan one payment from done") |

If someone changes the shared starting state (you pull a commit that touches
`data/`), the server warns you at startup and suggests `npm run data:reset`.

Setup tables (settings, people, reasons, rewards, auto replies, example
transactions) live **only** in `data/`. Edit them there; the change applies on
the next request. Trusted circles are an activity table: `data/circles.csv` is
the starting state, and people change their own circles in the app.

## Where each mode reads from

- **`npm run dev`**: the backend server reads setup tables from `data/` and
  activity from `data/local/`, on every request. Save an edit, and it shows on
  the next refresh (within about 2 seconds).
- **GitHub Pages / `npm run dev:browser`**: these files are bundled into the page
  when it is built. Activity is then kept in the visitor's browser; use the
  **Data** button in the top bar to download it as CSV.

If an edit can't be read, the app shows exactly where, e.g.
`people.csv, line 3, column "opening_balance": "twenty grand" is not an amount in dollars`.

## Conventions

| Kind | Format | Examples |
| --- | --- | --- |
| Money | Dollars. `$` and thousands commas are fine. | `4328.50`, `$4,328.50`, `-157.50` |
| Yes/no | `yes`/`no`, `true`/`false`, `1`/`0` | `yes` |
| Times | ISO 8601, UTC | `2026-11-05T15:00:00.000Z` |
| Dates | `YYYY-MM-DD` | `2026-12-05` |
| Text with commas | Wrap in double quotes; double any quote inside | `"Two nights, breakfast included"` |

Column order doesn't matter, because columns are matched by their header name.
Extra columns are ignored.

---

## Setup tables (edited by you, read-only to the app)

### `settings.csv`: the business rules

| key | Meaning | Default |
| --- | --- | --- |
| `fee_rate_percent` | One-time service fee, added to what the borrower repays | `5` |
| `min_request` / `max_request` | Request limits in whole dollars. Borrowers can ask for any whole-dollar amount in between | `500` / `5000` |
| `request_step` | How far the − and + buttons move the amount, in dollars. Not a rule: borrowers can also type any amount | `250` |
| `min_term_months` / `max_term_months` | Shortest and longest repayment term. Borrowers can pick any whole number of months in between | `3` / `24` |
| `terms_months` | Suggested terms shown as one-tap choices, separated by `\|`; each must be between `min_term_months` and `max_term_months`. "Another term" lets the borrower type any other | `6\|10\|12` |
| `default_request` | Amount the request screen starts at, in dollars (must be between `min_request` and `max_request`) | `1500` |
| `default_term_months` | Term the request screen starts at (between `min_term_months` and `max_term_months`) | `10` |
| `lender_offer_amounts` | Quick-pick amounts a lender sees when offering, in dollars, separated by `\|`. Only amounts up to the request are shown; a "The full $X" choice appears when the request is larger than all of them | `250\|500\|1000` |
| `max_pauses` | One-month pauses allowed per loan | `1` |
| `restructure_options` | How a borrower can change the plan of an active loan, separated by `\|`: `term` (a different number of remaining payments) and/or `monthly` (the most they can pay each month). Blank turns restructuring off | `term\|monthly` |
| `max_restructures` | Approved plan changes allowed per loan (declined ones don't count); `0` turns restructuring off | `1` |
| `restructure_max_extra_months` | How many payments a new plan can add to those left | `6` |
| `restructure_min_payment` | Smallest monthly payment a new plan can have, in whole dollars | `25` |
| `pilot_signup_url` | Where the **Join the pilot** button on both FamilyShield homes goes, e.g. the waitlist Google Form, or a short link that counts clicks and forwards to it. Must start with `https://`; blank hides the button | the waitlist form |
| `overdue_grace_days` | Days after a due date before an unpaid payment counts as **overdue**. Until they catch up, the borrower can't offer to lend | `3` |
| `points_per_helper` | Points per relative who funds the loan | `100` |
| `points_per_on_time_payment` | Points per on-time payment | `80` |
| `points_on_full_repayment` | Bonus at full repayment | `200` |

Changes apply to **new** requests and actions. Fees already written into a
signed agreement don't change.

### `people.csv`: bank customers

`id` (used everywhere else), `first_name`, `last_name`, `account_label`,
`opening_balance`, `email`, `phone`. A person's balance is `opening_balance`
plus all their rows in `transactions.csv`. Everyone listed here appears in the
top bar's **Viewing as** menu.

`email` and `phone` are how others add this person to their trusted circle.
Both are optional, but no two people may share one. Phones are US numbers
(10 digits; area code and exchange don't start with 0 or 1), written however
you like (`(607) 555-0102`, `607-555-0102` and `+1 607 555 0102` are the same).
Use `example.com` emails and `555-01xx` numbers so they stay fictional.

### `auto_replies.csv`: relatives the mockup plays automatically

| Column | Meaning |
| --- | --- |
| `member_id` | Who |
| `reply_after_seconds` | Delay after a request is created |
| `reply` | `offer` or `decline` |
| `offer_amount` | Dollars offered (capped at the request; blank = the full request) |
| `note` | Message shown to the borrower |
| `auto_sign` | Sign the agreement automatically after the borrower signs |
| `auto_approve_pause` | Approve pause requests automatically |
| `auto_approve_restructure` | Approve a borrower's new plan automatically (blank = same as `auto_approve_pause`) |

**Empty in the shared data**: nobody answers on their own, so every reply,
signature, pause and new-plan answer is made by switching to that person in **Viewing
as**. Add a row to script someone, e.g. to demo the borrower's side alone;
anyone not listed waits for a real person.

### `reasons.csv`: what can happen

The "What happened?" choices on the request screen, in the order shown:
`id` (one of `car`, `medical`, `job`, `other`; stored on the loan), `label`
(the button text) and `template` (the description it pre-fills, which the
borrower can rewrite). Remove a row to hide that choice. If the file is
missing, the built-in four are used. A **Write my own** choice always follows
them: the borrower types what happened (up to 40 characters), and the loan is
saved with reason `custom` and their words in `reason_label`. It isn't a row
here, so `custom` can't be used as an `id`.

### `example_transactions.csv`: everyday bank activity

Rows shown under the FamilyShield postings on the bank home, for realism only:
`id`, `date` (`YYYY-MM-DD`), `name`, `category` and `amount` (+ in, − out).
Everyone sees the same rows, and they are **not** counted in any balance.

### `rewards.csv`: partner offers

`id`, `name`, `short_label`, `points_needed`, `category`, `partner`,
`headline`, `detail`, `terms`, `valid_for_months`. Offers unlock only when a
loan is fully repaid **and** the family's points reach `points_needed`.

---

## Activity tables (written by the app, editable by you)

The app writes these in your working copy (`data/local/`). The copies in
`data/` are the shared starting state: header-only by default, so the story
starts fresh. The exception is `circles.csv`, which starts with the demo
family's circles. **Reset** in the top bar copies them over your working copy.
Setup tables are untouched.

| File | One row per | Columns |
| --- | --- | --- |
| `new_people.csv` | account created by adding someone | `id`, `first_name`, `last_name`, `email`, `phone`, `created_by` (who added them), `created_at`. Written when someone adds an email or phone that nobody in `people.csv` has; these people start with a $0 balance and also appear in **Viewing as**. Empty in the shared starting state |
| `circles.csv` | (owner, member) pair | `owner_id`, `member_id`, `nickname` (how the owner refers to them, e.g. "Mom"; blank = their first name). A request goes to everyone in the borrower's circle when it is created. Edited from the app (docs/API.md, "Trusted circle"); a member can't be the owner or appear twice for the same owner |
| `loans.csv` | request / loan | `id`, `borrower_id`, `reason` (car, medical, job, other, custom), `reason_label` (the borrower's own words, only for custom), `purpose`, `amount`, `months`, `status` (collecting, signing, active, repaid, cancelled), `created_at`, `funded_at`, `repaid_at`, `points`, `pauses_used`, `restructures_used` (approved plan changes) |
| `offers.csv` | person asked | `loan_id`, `member_id`, `status` (pending, offered, declined, expired), `amount`, `accepted`, `taken` (how much of the offer the borrower takes, in dollars; blank = all of it), `note`, `responded_at` |
| `agreements.csv` | lender | `loan_id`, `lender_id`, `principal`, `interest_rate_percent`, `fee`, `total` (always recalculated as principal + fee), `borrower_signed_at`, `lender_signed_at` |
| `installments.csv` | monthly payment | `loan_id`, `number` (1, 2, …), `due_date`, `amount`, `paid_at`, `on_time` |
| `installment_splits.csv` | who gets what from a payment | `loan_id`, `number`, `pays_to` (a lender id, or `fee`), `amount`. These are the source of truth: an installment's amount is the sum of its splits |
| `points_log.csv` | points award | `loan_id`, `at`, `points`, `reason` (help, on-time, complete), `label` |
| `pauses.csv` | pause request | `loan_id`, `status` (pending, approved, declined), `requested_at` |
| `pause_answers.csv` | lender's pause answer | `loan_id`, `lender_id`, `answer` (yes, no, or blank = not answered) |
| `restructures.csv` | the borrower's latest new plan (D1) | `loan_id`, `status` (pending, approved, declined), `kind` (term, monthly), `months` (payments left under the new plan), `monthly` (the borrower's monthly target in dollars, only for monthly), `from_months` (payments left when proposed), `requested_at`, `decided_at`. When approved, the new installments are in `installments.csv` |
| `restructure_answers.csv` | lender's answer on a new plan | `loan_id`, `lender_id`, `answer` (yes, no, or blank = not answered) |
| `claimed_rewards.csv` | claimed offer | `loan_id`, `reward_id`, `code` |
| `transactions.csv` | bank posting | `id`, `user_id`, `at`, `amount` (+ in, − out), `memo` |
| `mockup_clock.csv` | the mockup's calendar | `days_ahead`: how many days the mockup runs ahead of the real date (**Skip ahead** in the top bar), so due dates pass and payments become overdue. Empty in the shared starting state, i.e. today |

Tip: to build a scenario, e.g. a loan that's one payment from done, play it in
the app until it's close, adjust `paid_at` dates or `points` in `data/local/`
by hand, then `npm run data:save` and commit it so everyone starts there.
