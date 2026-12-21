import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthApi, SESSION_STORAGE_KEY, type AuthApi } from '../features/auth/api';
import type { AuthSession } from '../features/auth/types';

const user = {
  id: '0d8d830e-11bd-440a-b72e-24c8bd3a519a',
  displayName: 'Sinh viên kiểm thử',
  role: 'USER' as const,
  verificationStatus: 'APPROVED' as const,
};
const session: AuthSession = {
  accessToken: 'stored-access-token',
  tokenType: 'Bearer',
  expiresIn: 3600,
  user,
};

const clients: AuthApi[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.clearSession();
  window.localStorage.clear();
  vi.useRealTimers();
});

function transportWith(handler?: (url: string, init?: RequestInit) => Response) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (handler) return handler(url, init);
    throw new Error(`Unexpected request ${url}`);
  });
}

function create(transport = transportWith()) {
  const client = createAuthApi('live', transport, undefined, window.localStorage);
  clients.push(client);
  return client;
}

function store(value: unknown) {
  window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(value));
}

describe('Session persistence in localStorage', () => {
  it('stores the session on login and restores it on init with the remaining lifetime', async () => {
    const transport = transportWith((url) => {
      if (url.endsWith('/auth/login')) {
        return Response.json({ success: true, data: session, timestamp: new Date().toISOString() });
      }
      throw new Error(`Unexpected request ${url}`);
    });
    const first = create(transport);
    await first.login({ email: 'student@ptit.edu.vn', password: 'secret-password' });

    const stored = JSON.parse(window.localStorage.getItem(SESSION_STORAGE_KEY) ?? 'null');
    expect(stored.session).toEqual(session);
    expect(stored.expiresAt).toBeGreaterThan(Date.now() + 3_590_000);

    // Simulate a page refresh: a fresh client restores synchronously on creation.
    const refreshed = create(transport);
    expect(refreshed.getSession()).toEqual(session);
  });

  it('sends the restored token with subsequent requests', async () => {
    store({ session, expiresAt: Date.now() + 60_000 });
    const transport = transportWith(() =>
      Response.json({
        success: true,
        data: [],
        meta: { page: 1, limit: 20, total: 0, totalPages: 0 },
        timestamp: new Date().toISOString(),
      }),
    );
    const client = create(transport);
    await client.listNotifications(1, false);
    const headers = new Headers(transport.mock.calls[0]?.[1]?.headers);
    expect(headers.get('Authorization')).toBe(`Bearer ${session.accessToken}`);
  });

  it('expires a restored session using the remaining time', () => {
    vi.useFakeTimers();
    store({ session, expiresAt: Date.now() + 30_000 });
    const client = create();
    expect(client.getSession()).not.toBeNull();
    vi.advanceTimersByTime(30_001);
    expect(client.getSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('discards expired, invalid, suspended and corrupted entries', () => {
    const cases: unknown[] = [
      { session, expiresAt: Date.now() - 1 },
      { session: { ...session, accessToken: '' }, expiresAt: Date.now() + 60_000 },
      {
        session: { ...session, user: { ...user, verificationStatus: 'SUSPENDED' } },
        expiresAt: Date.now() + 60_000,
      },
      { session },
    ];
    for (const value of cases) {
      store(value);
      expect(create().getSession()).toBeNull();
      expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    }
    window.localStorage.setItem(SESSION_STORAGE_KEY, '{not json');
    expect(create().getSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('removes the stored entry when the session is cleared', () => {
    store({ session, expiresAt: Date.now() + 60_000 });
    const client = create();
    expect(client.getSession()).not.toBeNull();
    client.clearSession();
    expect(client.getSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('follows sign-out and sign-in from another tab through the storage event', () => {
    store({ session, expiresAt: Date.now() + 60_000 });
    const client = create();
    const listener = vi.fn();
    client.subscribe(listener);

    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_STORAGE_KEY }));
    expect(client.getSession()).toBeNull();
    expect(listener).toHaveBeenCalled();

    const other = { ...session, accessToken: 'other-tab-token' };
    store({ session: other, expiresAt: Date.now() + 60_000 });
    window.dispatchEvent(new StorageEvent('storage', { key: SESSION_STORAGE_KEY }));
    expect(client.getSession()).toEqual(other);
  });

  it('survives storage that throws (private mode)', async () => {
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const transport = transportWith(() =>
      Response.json({ success: true, data: session, timestamp: new Date().toISOString() }),
    );
    const client = createAuthApi('live', transport, undefined, broken);
    clients.push(client);
    expect(client.getSession()).toBeNull();
    await client.login({ email: 'student@ptit.edu.vn', password: 'secret-password' });
    expect(client.getSession()).toEqual(session);
    client.clearSession();
    expect(client.getSession()).toBeNull();
  });

  it('does not persist when no store is injected (tests, mock mode)', async () => {
    const transport = transportWith(() =>
      Response.json({ success: true, data: session, timestamp: new Date().toISOString() }),
    );
    const client = createAuthApi('live', transport);
    clients.push(client);
    await client.login({ email: 'student@ptit.edu.vn', password: 'secret-password' });
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });
});
