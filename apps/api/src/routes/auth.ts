import { Router } from 'express';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { loginSchema, ROLE_PERMISSIONS, UserRole } from '@clientsphere/shared';
import { config } from '../config';
import { getDb } from '../db/pool';
import { authenticateJwt } from '../middleware/auth';
import { AppError } from '../middleware/requestContext';
import { recordAuditLog } from '../services/auditService';
import { sha256Hex, verifyPassword } from '../utils/crypto';

export const authRouter = Router();

function issueTokenPair(user: {
  id: string;
  org_id: string;
  team_id: string | null;
  role: UserRole;
  email: string;
  full_name: string;
}) {
  const accessToken = jwt.sign(
    {
      type: 'access',
      userId: user.id,
      orgId: user.org_id,
      teamId: user.team_id,
      role: user.role,
      email: user.email,
      fullName: user.full_name,
    },
    config.jwtAccessSecret,
    { expiresIn: config.jwtAccessExpiresIn as any }
  );

  const rawRefresh = crypto.randomBytes(48).toString('hex');
  return { accessToken, rawRefresh };
}

authRouter.get('/demo-accounts', async (_req, res, next) => {
  try {
    const db = getDb();
    const usersRes = await db.query<{
      id: string;
      email: string;
      full_name: string;
      role: UserRole;
      team_id: string | null;
    }>(
      `SELECT id, email, full_name, role, team_id
       FROM users
       WHERE is_active = TRUE
       ORDER BY CASE role
         WHEN 'crm_admin' THEN 1
         WHEN 'sales_manager' THEN 2
         WHEN 'sales_rep' THEN 3
         WHEN 'marketing_user' THEN 4
         ELSE 5 END, full_name ASC`
    );
    res.json({
      data: usersRes.rows.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.full_name,
        role: u.role,
        teamId: u.team_id,
      })),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.parse(req.body);
    const db = getDb();
    const userRes = await db.query<{
      id: string;
      org_id: string;
      team_id: string | null;
      email: string;
      password_hash: string;
      full_name: string;
      role: UserRole;
      is_active: boolean;
    }>(
      `SELECT id, org_id, team_id, email, password_hash, full_name, role, is_active
       FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [parsed.email]
    );

    if (userRes.rows.length === 0) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    const user = userRes.rows[0];
    if (!user.is_active) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'User account is deactivated');
    }
    if (!verifyPassword(parsed.password, user.password_hash)) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const { accessToken, rawRefresh } = issueTokenPair(user);
    const familyId = crypto.randomUUID();
    const tokenHash = sha256Hex(rawRefresh);

    await db.query(
      `INSERT INTO refresh_tokens (org_id, user_id, family_id, token_hash, expires_at, user_agent, ip_address)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '7 days', $5, $6)`,
      [user.org_id, user.id, familyId, tokenHash, req.headers['user-agent'] || 'unknown', req.ip || 'unknown']
    );

    await recordAuditLog({
      orgId: user.org_id,
      actorId: user.id,
      actorRole: user.role,
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
      requestId: req.requestId,
      ipAddress: req.ip,
    });

    res.json({
      data: {
        accessToken,
        refreshToken: rawRefresh,
        user: {
          userId: user.id,
          orgId: user.org_id,
          teamId: user.team_id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          permissions: ROLE_PERMISSIONS[user.role],
        },
      },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const refreshToken = String(req.body?.refreshToken || '').trim();
    if (!refreshToken) {
      throw new AppError(400, 'MISSING_REFRESH_TOKEN', 'refreshToken is required');
    }
    const db = getDb();
    const tokenHash = sha256Hex(refreshToken);

    const tokenRes = await db.query<{
      id: string;
      org_id: string;
      user_id: string;
      family_id: string;
      revoked_at: string | null;
      expires_at: string;
    }>(
      `SELECT id, org_id, user_id, family_id, revoked_at, expires_at
       FROM refresh_tokens WHERE token_hash = $1 LIMIT 1`,
      [tokenHash]
    );

    if (tokenRes.rows.length === 0) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is not recognized');
    }
    const existing = tokenRes.rows[0];

    // Token reuse detection: revoke entire token family
    if (existing.revoked_at) {
      await db.query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`,
        [existing.family_id]
      );
      throw new AppError(401, 'REFRESH_TOKEN_REUSED', 'Refresh token reuse detected; session family revoked');
    }

    if (new Date(existing.expires_at).getTime() <= Date.now()) {
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
    }

    const userRes = await db.query<any>(
      `SELECT id, org_id, team_id, email, full_name, role, is_active FROM users WHERE id = $1`,
      [existing.user_id]
    );
    if (userRes.rows.length === 0 || !userRes.rows[0].is_active) {
      throw new AppError(401, 'USER_INACTIVE', 'User is inactive or missing');
    }
    const user = userRes.rows[0];

    const { accessToken, rawRefresh } = issueTokenPair(user);
    const nextId = crypto.randomUUID();
    const nextHash = sha256Hex(rawRefresh);

    await db.withTransaction(async (tx) => {
      await tx.query(
        `UPDATE refresh_tokens SET revoked_at = NOW(), replaced_by_id = $1 WHERE id = $2`,
        [nextId, existing.id]
      );
      await tx.query(
        `INSERT INTO refresh_tokens (id, org_id, user_id, family_id, token_hash, expires_at, user_agent, ip_address)
         VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '7 days', $6, $7)`,
        [nextId, user.org_id, user.id, existing.family_id, nextHash, req.headers['user-agent'] || 'unknown', req.ip || 'unknown']
      );
    });

    res.json({
      data: { accessToken, refreshToken: rawRefresh },
      meta: { requestId: req.requestId },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const refreshToken = String(req.body?.refreshToken || '').trim();
    if (refreshToken) {
      const db = getDb();
      await db.query(
        `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1 AND revoked_at IS NULL`,
        [sha256Hex(refreshToken)]
      );
    }
    res.json({ data: { revoked: true }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout-all', authenticateJwt, async (req, res, next) => {
  try {
    const db = getDb();
    await db.query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND org_id = $2 AND revoked_at IS NULL`,
      [req.user!.userId, req.user!.orgId]
    );
    await recordAuditLog({
      orgId: req.user!.orgId,
      actorId: req.user!.userId,
      actorRole: req.user!.role,
      action: 'AUTH_LOGOUT_ALL',
      entityType: 'user',
      entityId: req.user!.userId,
      requestId: req.requestId,
    });
    res.json({ data: { revokedAll: true }, meta: { requestId: req.requestId } });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', authenticateJwt, async (req, res) => {
  res.json({
    data: {
      ...req.user,
      permissions: ROLE_PERMISSIONS[req.user!.role],
    },
    meta: { requestId: req.requestId },
  });
});
