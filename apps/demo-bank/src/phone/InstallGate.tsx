import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';

/** Chrome/Android's install prompt (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Mac') && navigator.maxTouchPoints > 1);
const isPhone = () => isIos() || /Android/.test(navigator.userAgent);
const SKIP = 'blueriver-install-skipped';

// Catch Android's install prompt as early as possible, before React renders.
let deferred: InstallPromptEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferred = e as InstallPromptEvent;
});

const ShareIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v12M8 7l4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" />
  </svg>
);
const PlusIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
    <rect x="3" y="3" width="18" height="18" rx="4" />
    <path d="M12 8v8M8 12h8" />
  </svg>
);
const DotsIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="5" r="2" />
    <circle cx="12" cy="12" r="2" />
    <circle cx="12" cy="19" r="2" />
  </svg>
);

/**
 * Opened from a QR code in the phone's browser, BlueRiver first asks to be
 * installed, so it then runs from its own home-screen icon, full screen, like
 * any banking app. Already installed (or on a computer): straight in.
 */
export function InstallGate(props: { children: ReactNode }) {
  const [skipped, setSkipped] = useState(() => {
    try {
      return sessionStorage.getItem(SKIP) === '1';
    } catch {
      return false;
    }
  });
  const [canPrompt, setCanPrompt] = useState(deferred !== null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const onPrompt = () => setCanPrompt(true);
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (skipped || isStandalone() || !isPhone()) return <>{props.children}</>;

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null;
    setCanPrompt(false);
    if (outcome === 'accepted') setInstalled(true);
  };
  const skip = () => {
    try {
      sessionStorage.setItem(SKIP, '1');
    } catch {
      /* fine */
    }
    setSkipped(true);
  };

  return (
    <div className="install">
      <img className="install-icon" src="./apple-touch-icon.png" alt="" width="96" height="96" />
      <h1>BlueRiver Bank</h1>
      <p className="install-sub">Get the app</p>

      {installed ? (
        <div className="install-card">
          <p className="install-done">Installed. Open BlueRiver from your home screen.</p>
        </div>
      ) : canPrompt ? (
        <div className="install-card">
          <button type="button" className="install-button" onClick={() => void install()}>
            Install
          </button>
        </div>
      ) : isIos() ? (
        <ol className="install-steps">
          <li>
            <span className="install-step-icon">
              <ShareIcon />
            </span>
            <span>
              Tap <strong>Share</strong> in the browser bar
            </span>
          </li>
          <li>
            <span className="install-step-icon">
              <PlusIcon />
            </span>
            <span>
              Choose <strong>Install app</strong> or <strong>Add to Home Screen</strong> or <strong>Use default browser</strong>
            </span>
          </li>
          <li>
            <span className="install-step-icon">
              <img src="./apple-touch-icon.png" alt="" width="22" height="22" style={{ borderRadius: 6 }} />
            </span>
            <span>
              Open <strong>BlueRiver</strong> from your home screen
            </span>
          </li>
        </ol>
      ) : (
        <ol className="install-steps">
          <li>
            <span className="install-step-icon">
              <DotsIcon />
            </span>
            <span>
              Tap the <strong>⋮ menu</strong> in the browser
            </span>
          </li>
          <li>
            <span className="install-step-icon">
              <PlusIcon />
            </span>
            <span>
              Choose <strong>Install app</strong> or <strong>Add to Home Screen</strong> or <strong>Use default browser</strong>
            </span>
          </li>
          <li>
            <span className="install-step-icon">
              <img src="./apple-touch-icon.png" alt="" width="22" height="22" style={{ borderRadius: 6 }} />
            </span>
            <span>
              Open <strong>BlueRiver</strong> from your home screen
            </span>
          </li>
        </ol>
      )}

      <button type="button" className="install-skip" onClick={skip}>
        Continue in browser
      </button>
    </div>
  );
}
