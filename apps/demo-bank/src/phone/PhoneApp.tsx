import { useCallback, useEffect, useRef, useState } from 'react';
import { formatMoney } from '@familyshield/core';
import type { AccountSummary, Eligibility, LoanCase } from '@familyshield/core';
import { mountFamilyShield } from '@familyshield/sdk';
import type { HostEvent } from '@familyshield/sdk';
import { BankHome, entrySubtitle } from '../BankHome';
import { SignIn } from './SignIn';
import { formatPhone, loadSession, phoneHost, saveSession } from './session';
import type { SignedIn } from './session';

interface Data {
  account: AccountSummary | null;
  myLoan: LoanCase | null;
  incoming: LoanCase[];
  eligibility: Eligibility | null;
}

/** Everything the bank home shows for one person, refreshed while the app is open. */
function usePhoneData(me: SignedIn, onGone: () => void) {
  const [data, setData] = useState<Data>({ account: null, myLoan: null, incoming: [], eligibility: null });
  const [offline, setOffline] = useState(false);
  const gone = useRef(onGone);
  gone.current = onGone;

  const refresh = useCallback(() => {
    if (document.visibilityState === 'hidden') return;
    const api = phoneHost.apiFor(me.id);
    Promise.all([phoneHost.account(me.id), api.getMyLoan(), api.getIncoming(), api.getEligibility()])
      .then(([account, myLoan, incoming, eligibility]) => {
        setData({ account, myLoan, incoming, eligibility });
        setOffline(false);
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? e.message : String(e);
        // The account no longer exists (the showcase data was reset): back to sign-up.
        if (/Unknown user/i.test(msg)) gone.current();
        else setOffline(true);
      });
  }, [me.id]);

  useEffect(() => {
    refresh();
    const unsubscribe = phoneHost.subscribe(refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);

  return { ...data, offline, refresh };
}

function toastFor(event: HostEvent): string | null {
  switch (event.type) {
    case 'request.sent':
      return `Request for ${formatMoney(event.amount)} sent to your trusted circle`;
    case 'loan.funded':
      return `${formatMoney(event.amount)} from your family arrived in your account`;
    case 'payment.made':
      return `Family payment of ${formatMoney(event.amount)} sent`;
    case 'loan.repaid':
      return 'Fully repaid. Nice work!';
    case 'reward.claimed':
      return `Offer claimed with ${event.partner}`;
    case 'error':
      return 'FamilyShield hit a problem. Please try again.';
    default:
      return null;
  }
}

/** FamilyShield, mounted inside BlueRiver's app with the SDK (inline mode). */
function FamilyShieldPanel(props: { userId: string; onClose: () => void; onEvent: (e: HostEvent) => void }) {
  const handlers = useRef(props);
  handlers.current = props;
  const mountRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mountRef.current) return;
    const handle = mountFamilyShield(mountRef.current, {
      api: phoneHost.apiFor(props.userId),
      onEvent: (event) => (event.type === 'close' ? handlers.current.onClose() : handlers.current.onEvent(event)),
    });
    return () => handle.unmount();
  }, [props.userId]);
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="FamilyShield">
      <div ref={mountRef} className="sheet-body" />
    </div>
  );
}

/** The "More" tab: who you are, the number your family adds you by, and log out. */
function MoreSheet(props: { me: SignedIn; onClose: () => void; onLogOut: () => void }) {
  return (
    <div className="more-backdrop" onClick={props.onClose}>
      <div className="more" role="dialog" aria-modal="true" aria-label="Your account" onClick={(e) => e.stopPropagation()}>
        <div className="more-grip" aria-hidden="true" />
        <div className="more-name">{props.me.nickname}</div>
        <div className="more-label">Your family adds you with this number</div>
        <div className="more-phone">{formatPhone(props.me.phone)}</div>
        <button type="button" className="more-logout" onClick={props.onLogOut}>
          Log out
        </button>
        <button type="button" className="more-close" onClick={props.onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

function SignedInApp(props: { me: SignedIn; onLogOut: () => void }) {
  const { me } = props;
  const data = usePhoneData(me, props.onLogOut);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3_500);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <div className="phone-app">
      <BankHome
        firstName={me.nickname}
        accountLabel={`Everyday Checking ••${me.phone.slice(-4)}`}
        account={data.account}
        entry={entrySubtitle(me.id, data.myLoan, data.incoming, data.eligibility)}
        onOpenFamilyShield={() => setOpen(true)}
        onMore={() => setMore(true)}
      />
      {data.offline ? (
        <div className="phone-offline" role="status">
          Reconnecting to BlueRiver…
        </div>
      ) : null}
      {open ? (
        <FamilyShieldPanel
          userId={me.id}
          onClose={() => {
            setOpen(false);
            data.refresh();
          }}
          onEvent={(e) => {
            const text = toastFor(e);
            if (text) setToast(text);
            data.refresh();
          }}
        />
      ) : null}
      {more ? <MoreSheet me={me} onClose={() => setMore(false)} onLogOut={props.onLogOut} /> : null}
      {toast ? (
        <div className="toast" role="status">
          {toast}
        </div>
      ) : null}
    </div>
  );
}

/** One phone is one person: signed in until they log out. */
export function PhoneApp() {
  const [me, setMe] = useState<SignedIn | null>(() => loadSession());
  const signIn = (s: SignedIn) => {
    saveSession(s);
    setMe(s);
  };
  const logOut = () => {
    saveSession(null);
    setMe(null);
  };
  return me ? <SignedInApp key={me.id} me={me} onLogOut={logOut} /> : <div className="phone-app"><SignIn onSignedIn={signIn} /></div>;
}
