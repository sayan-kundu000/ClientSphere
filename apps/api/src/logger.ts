const REDACT_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'token',
  'refreshtoken',
  'refresh_token',
  'accesstoken',
  'access_token',
  'secret',
  'authorization',
  'taxidlast4',
  'tax_id_last4',
  'personalphone',
  'personal_phone',
  'api_key',
  'apikey',
]);

function redactValue(val: unknown, depth = 0): unknown {
  if (depth > 5 || val === null || val === undefined) return val;
  if (Array.isArray(val)) return val.map((v) => redactValue(v, depth + 1));
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (REDACT_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return val;
}

export function logInfo(message: string, context: Record<string, unknown> = {}): void {
  const entry = {
    level: 'info',
    timestamp: new Date().toISOString(),
    service: 'clientsphere-api',
    message,
    ...(redactValue(context) as Record<string, unknown>),
  };
  console.log(JSON.stringify(entry));
}

export function logWarn(message: string, context: Record<string, unknown> = {}): void {
  const entry = {
    level: 'warn',
    timestamp: new Date().toISOString(),
    service: 'clientsphere-api',
    message,
    ...(redactValue(context) as Record<string, unknown>),
  };
  console.warn(JSON.stringify(entry));
}

export function logError(message: string, error?: unknown, context: Record<string, unknown> = {}): void {
  const errInfo =
    error instanceof Error
      ? { errorName: error.name, errorMessage: error.message }
      : { errorMessage: String(error ?? 'Unknown error') };
  const entry = {
    level: 'error',
    timestamp: new Date().toISOString(),
    service: 'clientsphere-api',
    message,
    ...errInfo,
    ...(redactValue(context) as Record<string, unknown>),
  };
  console.error(JSON.stringify(entry));
}
