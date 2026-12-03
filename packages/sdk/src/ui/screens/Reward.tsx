import { addMonths, formatDate, rewardStatus } from '@familyshield/core';
import type { LoanCase } from '@familyshield/core';
import { useFs } from '../context';
import { Button, Notice, Screen, Terms } from '../kit';

export function Reward({ loan, rewardId }: { loan: LoanCase; rewardId: string }) {
  const { api, run, emit, nameOf, data } = useFs();
  const reward = data.config.rewards.find((r) => r.id === rewardId);
  if (!reward) return null;
  const status = rewardStatus(loan, reward);
  const code = loan.claimedRewards[reward.id];
  const unlockedOn = (loan.repaidAt ?? new Date().toISOString()).slice(0, 10);
  const helpers = loan.agreements.map((a) => nameOf(a.lenderId));
  // A lender sees the offer and the family code; only the borrower claims it.
  const asLender = loan.borrowerId !== data.profile.me.id;
  const borrower = nameOf(loan.borrowerId);
  // A lender's copy of the loan only lists their own agreement, so name the borrower and "family" instead.
  const sharedWith = asLender ? `${borrower} and the family who helped` : helpers.join(' and ');

  const claim = async () => {
    const after = await run(() => api.claimReward(loan.id, reward.id));
    if (after) emit({ type: 'reward.claimed', loanId: loan.id, rewardId: reward.id, partner: reward.partner });
  };

  return (
    <Screen title={reward.name} eyebrow="FamilyShield rewards">
      <section className="fs-card soft">
        <div className="fs-tiny" style={{ fontWeight: 800, letterSpacing: '.06em', color: '#3B4659' }}>
          PARTNER OFFER · {reward.partner.toUpperCase()}
        </div>
        <h2 className="fs-h2" style={{ fontSize: 28 }}>{reward.headline}</h2>
        <p className="fs-small" style={{ margin: 0, color: '#3B4659' }}>{reward.detail}</p>
        <div className="fs-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="fs-pill" style={{ background: '#fff' }}>{reward.threshold.toLocaleString('en-US')} pts reward</span>
          <span className="fs-pill" style={{ background: '#fff' }}>Unlocked {formatDate(unlockedOn)}</span>
        </div>
      </section>

      <section className="fs-card flush">
        <Terms
          rows={[
            ['Who can use it', `You, ${sharedWith}: one shared booking`],
            ['Valid until', formatDate(addMonths(unlockedOn, reward.validForMonths))],
            ['Terms', reward.terms],
          ]}
        />
      </section>

      {code ? (
        <>
          <div className="fs-code">
            <div className="fs-tiny fs-muted" style={{ fontWeight: 800, letterSpacing: '.06em' }}>YOUR FAMILY CODE</div>
            <strong>{code}</strong>
            <div className="fs-small" style={{ color: '#3B4659' }}>
              {asLender ? `Claimed by ${borrower} · shared with you in FamilyShield` : `Shared with ${sharedWith} in FamilyShield`}
            </div>
          </div>
          <Button variant="dark">Book with {reward.partner}</Button>
        </>
      ) : asLender ? (
        <Notice kind="info">
          {status === 'available'
            ? `${borrower} can claim this offer for the family. The code then shows here for you too.`
            : `This offer opens when ${borrower} has fully repaid. Once claimed, the code shows here for you too.`}
        </Notice>
      ) : (
        <Button disabled={status !== 'available'} onClick={claim}>
          Claim offer for my family
        </Button>
      )}

      <Notice kind="info">
        The discount is funded by {reward.partner}, not by your bank or family. When you book through this offer, {reward.partner} pays
        FamilyShield a referral fee. It never adds to your price.
      </Notice>
    </Screen>
  );
}
