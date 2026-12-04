export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly requestId?: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, requestId?: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

const TOKEN_STORAGE_KEY = 'clientsphere_tokens_v1';

export interface StoredTokens {
  accessToken: string;
  refreshToken: string;
}

export function getStoredTokens(): StoredTokens | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as StoredTokens) : null;
  } catch {
    return null;
  }
}

export function setStoredTokens(tokens: StoredTokens | null): void {
  if (typeof window === 'undefined') return;
  if (!tokens) {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } else {
    localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify(tokens));
  }
}

let refreshPromise: Promise<StoredTokens | null> | null = null;

async function attemptTokenRefresh(): Promise<StoredTokens | null> {
  const current = getStoredTokens();
  if (!current?.refreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch('/backend/api/v1/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refreshToken: current.refreshToken }),
        });
        if (!res.ok) {
          setStoredTokens(null);
          return null;
        }
        const json = await res.json();
        const next: StoredTokens = json.data;
        setStoredTokens(next);
        return next;
      } catch {
        setStoredTokens(null);
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

export async function apiFetch<T = any>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const { skipAuth, headers: customHeaders, ...rest } = options;
  const tokens = getStoredTokens();
  const headers = new Headers(customHeaders || {});
  if (!headers.has('Content-Type') && rest.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!skipAuth && tokens?.accessToken) {
    headers.set('Authorization', `Bearer ${tokens.accessToken}`);
  }

  const url = path.startsWith('/backend') ? path : `/backend${path}`;
  let res = await fetch(url, { ...rest, headers });

  if (res.status === 401 && !skipAuth && tokens?.refreshToken) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed?.accessToken) {
      headers.set('Authorization', `Bearer ${refreshed.accessToken}`);
      res = await fetch(url, { ...rest, headers });
    }
  }

  const text = await res.text();
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }

  if (!res.ok) {
    const err = json?.error || {};
    throw new ApiClientError(
      res.status,
      err.code || 'HTTP_ERROR',
      err.message || `Request failed with status ${res.status}`,
      err.requestId,
      err.details
    );
  }

  return json as T;
}

export function formatCurrency(amount: number | string | null | undefined): string {
  const n = Number(amount || 0);
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(n);
}
