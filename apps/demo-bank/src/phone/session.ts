import { createServerMockup } from '@familyshield/sdk/mockup';

/**
 * The phone app (app.html): the BlueRiver bank app as one real person, for the
 * live showcase. It always talks to the backend server: people sign up with a
 * phone number, and everyone's phone shares the same data.
 */
export const apiBase = (import.meta.env.VITE_API_URL || '/v1').replace(/\/$/, '');

/** A calmer refresh than the desktop demo's, since a whole room polls the server. */
export const phoneHost = createServerMockup({ baseUrl: apiBase, pollIntervalMs: 3_000 });

export interface SignedIn {
  id: string;
  nickname: string;
  /** 10 digits. */
  phone: string;
}

/**
 * The two-phone stage page (/stage) shows the app twice, as /app?phone=1 and
 * /app?phone=2: each frame keeps its own sign-in, so the two phones are two people.
 */
const slot = new URLSearchParams(window.location.search).get('phone');
const KEY = `familyshield-phone-session-v1${slot && /^\w{1,12}$/.test(slot) ? `:${slot}` : ''}`;

/** Who this phone is signed in as. One phone is one person until they log out. */
export function loadSession(): SignedIn | null {
  try {
    const raw = localStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as SignedIn) : null;
    return s && typeof s.id === 'string' && typeof s.phone === 'string' ? s : null;
  } catch {
    return null;
  }
}

export function saveSession(s: SignedIn | null) {
  try {
    if (s) localStorage.setItem(KEY, JSON.stringify(s));
    else localStorage.removeItem(KEY);
  } catch {
    /* private browsing: the session lasts until the page closes */
  }
}

async function post(path: string, body: unknown): Promise<SignedIn> {
  let res: Response;
  try {
    res = await fetch(`${apiBase}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('Can’t reach BlueRiver right now. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as SignedIn & { error?: { message?: string } };
  if (!res.ok) throw new Error(data.error?.message ?? 'Something went wrong. Please try again.');
  return { id: data.id, nickname: data.nickname, phone: data.phone };
}

export const register = (phone: string, nickname: string) => post('/auth/register', { phone, nickname });
export const login = (phone: string) => post('/auth/login', { phone });

/** (212) 555-0199 */
export const formatPhone = (d: string) => (d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : d);
