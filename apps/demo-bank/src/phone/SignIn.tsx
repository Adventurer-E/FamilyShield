import { useState } from 'react';
import type { FormEvent } from 'react';
import { login, register } from './session';
import type { SignedIn } from './session';

/** BlueRiver Bank's welcome screen: open an account, or log back in. */
export function SignIn(props: { onSignedIn: (s: SignedIn) => void }) {
  const [tab, setTab] = useState<'signup' | 'login'>('signup');
  const [phone, setPhone] = useState('');
  const [nickname, setNickname] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      props.onSignedIn(tab === 'signup' ? await register(phone, nickname) : await login(phone));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const switchTab = (t: 'signup' | 'login') => {
    setTab(t);
    setError(null);
  };

  return (
    <div className="signin">
      <div className="signin-hero">
        <div className="logo signin-logo">
          <svg width="34" height="22" viewBox="0 0 34 22" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
            <path d="M2 8c5-5 10-5 15 0s10 5 15 0" />
            <path d="M2 16c5-5 10-5 15 0s10 5 15 0" />
          </svg>
          BlueRiver Bank
        </div>
        <h1>{tab === 'signup' ? 'Open your account' : 'Welcome back'}</h1>
        <p>{tab === 'signup' ? 'It takes ten seconds. Your family can then find you by your phone number.' : 'Log in with the phone number you signed up with.'}</p>
      </div>

      <div className="signin-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'signup'} onClick={() => switchTab('signup')}>
          Sign up
        </button>
        <button type="button" role="tab" aria-selected={tab === 'login'} onClick={() => switchTab('login')}>
          Log in
        </button>
      </div>

      <form className="signin-form" onSubmit={submit}>
        <label>
          <span>Phone number</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(607) 555-0102"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            required
          />
        </label>
        {tab === 'signup' ? (
          <label>
            <span>Nickname</span>
            <input
              type="text"
              autoComplete="nickname"
              placeholder="What your family calls you"
              maxLength={40}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              required
            />
          </label>
        ) : null}
        {error ? (
          <p className="signin-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="signin-submit" disabled={busy}>
          {busy ? 'One moment…' : tab === 'signup' ? 'Open my account' : 'Log in'}
        </button>
      </form>

      <p className="signin-fine">A demo bank for the FamilyShield showcase. Balances are pretend money.</p>
    </div>
  );
}
