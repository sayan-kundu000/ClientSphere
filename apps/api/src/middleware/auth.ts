import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { hasPermission, UserRole } from '@clientsphere/shared';
import { config } from '../config';
import { AppError } from './requestContext';
import { getDb } from '../db/pool';

export interface AuthUser {
  userId: string;
  orgId: string;
  teamId: string | null;
  role: UserRole;
  email: string;
  fullName: string;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
    }
  }
}

export function authenticateJwt(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is missing'));
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    const payload = jwt.verify(token, config.jwtAccessSecret) as AuthUser & { type?: string };
    if (payload.type && payload.type !== 'access') {
      next(new AppError(401, 'INVALID_TOKEN_TYPE', 'Refresh tokens cannot be used for API access'));
      return;
    }
    req.user = {
      userId: payload.userId,
      orgId: payload.orgId,
      teamId: payload.teamId ?? null,
      role: payload.role,
      email: payload.email,
      fullName: payload.fullName,
    };
    next();
  } catch {
    next(new AppError(401, 'INVALID_OR_EXPIRED_TOKEN', 'Authentication token is invalid or expired'));
  }
}

export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (!hasPermission(req.user.role, permission)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `Role '${req.user.role}' lacks required permission '${permission}'`
        )
      );
      return;
    }
    next();
  };
}

/**
 * Checks whether an authenticated user can access (read or write) a CRM record,
 * factoring in role, ownership, team hierarchy, sharing_rules, and opportunity_team_members.
 */
export async function authorizeRecordAccess(params: {
  user: AuthUser;
  entityType: 'lead' | 'contact' | 'company' | 'opportunity';
  recordId: string;
  requiredAccess: 'read' | 'read_write';
}): Promise<{ allowed: boolean; ownerId: string | null; teamId: string | null }> {
  const { user, entityType, recordId, requiredAccess } = params;
  const db = getDb();

  const tableMap = {
    lead: 'leads',
    contact: 'contacts',
    company: 'companies',
    opportunity: 'opportunities',
  } as const;
  const table = tableMap[entityType];

  const recRes = await db.query<{ owner_id: string | null; team_id: string | null }>(
    `SELECT owner_id, team_id FROM ${table} WHERE id = $1 AND org_id = $2`,
    [recordId, user.orgId]
  );
  if (!recRes.rows.length) {
    throw new AppError(404, 'NOT_FOUND', `${entityType} not found`);
  }
  const record = recRes.rows[0];

  // Admin has org-wide full access
  if (user.role === 'crm_admin') {
    return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
  }

  // Record owner always has access if role allows the module
  if (record.owner_id && record.owner_id === user.userId) {
    return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
  }

  // Sales Manager has full access across their team and read across org
  if (user.role === 'sales_manager') {
    if (!user.teamId || record.team_id === user.teamId || requiredAccess === 'read') {
      return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
    }
  }

  // Marketing user can read/write leads & read/write contacts for campaign/import workflows
  if (user.role === 'marketing_user' && (entityType === 'lead' || entityType === 'contact' || entityType === 'company')) {
    return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
  }

  // Support user can read contacts/companies/opportunities across org and log activities/update support contacts
  if (user.role === 'support_user' && (entityType === 'contact' || entityType === 'company' || (entityType === 'opportunity' && requiredAccess === 'read'))) {
    return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
  }

  // Collaborative Opportunity Team membership (Capstone Requirement)
  if (entityType === 'opportunity') {
    const teamMemRes = await db.query<{ access_level: string }>(
      `SELECT access_level FROM opportunity_team_members
       WHERE org_id = $1 AND opportunity_id = $2 AND user_id = $3`,
      [user.orgId, recordId, user.userId]
    );
    if (teamMemRes.rows.length > 0) {
      const level = teamMemRes.rows[0].access_level;
      if (requiredAccess === 'read' || level === 'read_write') {
        return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
      }
    }
  }

  // Explicit sharing_rules evaluation
  const shareRes = await db.query<{ access_level: string }>(
    `SELECT access_level FROM sharing_rules
     WHERE org_id = $1
       AND entity_type = $2
       AND (source_team_id IS NULL OR source_team_id = $3)
       AND (target_team_id IS NULL OR target_team_id = $4)
       AND (target_role IS NULL OR target_role = $5)`,
    [user.orgId, entityType, record.team_id, user.teamId, user.role]
  );

  for (const rule of shareRes.rows) {
    if (requiredAccess === 'read' || rule.access_level === 'read_write') {
      return { allowed: true, ownerId: record.owner_id, teamId: record.team_id };
    }
  }

  return { allowed: false, ownerId: record.owner_id, teamId: record.team_id };
}

export function canViewSensitiveContactFields(role: UserRole): boolean {
  return role === 'crm_admin' || role === 'sales_manager';
}

export function canViewSensitiveOpportunityFields(role: UserRole): boolean {
  return role === 'crm_admin' || role === 'sales_manager';
}
