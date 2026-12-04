import { getDb } from '../db/pool';
import { sha256Hex } from '../utils/crypto';
import { AppError } from '../middleware/requestContext';

export async function checkIdempotency(params: {
  orgId: string;
  key: string | undefined;
  method: string;
  path: string;
  payload: unknown;
}): Promise<{ hit: boolean; status?: number; body?: unknown; requestHash: string }> {
  const requestHash = sha256Hex(JSON.stringify(params.payload ?? {}));
  if (!params.key) {
    return { hit: false, requestHash };
  }
  const db = getDb();
  const res = await db.query<{
    request_hash: string;
    response_status: number;
    response_body: unknown;
  }>(
    `SELECT request_hash, response_status, response_body
     FROM idempotency_keys
     WHERE org_id = $1 AND idempotency_key = $2 AND method = $3 AND path = $4 AND expires_at > NOW()`,
    [params.orgId, params.key, params.method, params.path]
  );

  if (res.rows.length === 0) {
    return { hit: false, requestHash };
  }
  const row = res.rows[0];
  if (row.request_hash !== requestHash) {
    throw new AppError(
      409,
      'IDEMPOTENCY_KEY_MISMATCH',
      'Idempotency-Key was already used with a different request payload'
    );
  }
  return {
    hit: true,
    status: row.response_status,
    body: row.response_body,
    requestHash,
  };
}

export async function saveIdempotency(params: {
  orgId: string;
  key: string | undefined;
  method: string;
  path: string;
  requestHash: string;
  status: number;
  body: unknown;
}): Promise<void> {
  if (!params.key) return;
  const db = getDb();
  await db.query(
    `INSERT INTO idempotency_keys (org_id, idempotency_key, method, path, request_hash, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (org_id, idempotency_key, method, path) DO NOTHING`,
    [
      params.orgId,
      params.key,
      params.method,
      params.path,
      params.requestHash,
      params.status,
      JSON.stringify(params.body),
    ]
  );
}
