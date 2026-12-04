import { z } from 'zod';

export const USER_ROLES = [
  'sales_rep',
  'sales_manager',
  'marketing_user',
  'support_user',
  'crm_admin',
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  sales_rep: 'Sales Representative',
  sales_manager: 'Sales Manager',
  marketing_user: 'Marketing User',
  support_user: 'Support User',
  crm_admin: 'CRM Administrator',
};

export const ROLE_PERMISSIONS: Record<UserRole, readonly string[]> = {
  sales_rep: [
    'leads:read',
    'leads:write',
    'leads:convert',
    'contacts:read',
    'contacts:write',
    'companies:read',
    'companies:write',
    'opportunities:read',
    'opportunities:write',
    'activities:read',
    'activities:write',
    'analytics:read',
  ],
  sales_manager: [
    'leads:read',
    'leads:write',
    'leads:convert',
    'leads:assign_team',
    'contacts:read',
    'contacts:write',
    'contacts:read_sensitive',
    'companies:read',
    'companies:write',
    'opportunities:read',
    'opportunities:write',
    'opportunities:read_sensitive',
    'opportunities:manage_team',
    'activities:read',
    'activities:write',
    'imports:read',
    'imports:write',
    'dedup:manage',
    'automations:read',
    'automations:write',
    'analytics:read',
    'sharing:manage',
    'audit:read_team',
  ],
  marketing_user: [
    'leads:read',
    'leads:write',
    'contacts:read',
    'contacts:write',
    'companies:read',
    'activities:read',
    'activities:write',
    'imports:read',
    'imports:write',
    'dedup:manage',
    'automations:read',
    'integrations:manage_capture',
    'analytics:read',
  ],
  support_user: [
    'contacts:read',
    'contacts:write',
    'companies:read',
    'opportunities:read',
    'activities:read',
    'activities:write',
    'integrations:read',
  ],
  crm_admin: ['*'],
};

export function hasPermission(role: UserRole, permission: string): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return perms.includes('*') || perms.includes(permission);
}

export const SENSITIVE_CONTACT_FIELDS = [
  'personalPhone',
  'taxIdLast4',
  'consentIp',
] as const;

export const SENSITIVE_OPPORTUNITY_FIELDS = [
  'marginPct',
  'discountFloor',
  'executiveNotes',
] as const;

export const LEAD_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'converted',
  'disqualified',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const ACTIVITY_TYPES = [
  'call',
  'email',
  'meeting',
  'note',
  'task',
  'status_change',
  'system_automation',
] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export const FORECAST_CATEGORIES = [
  'pipeline',
  'best_case',
  'commit',
  'closed',
  'omitted',
] as const;
export type ForecastCategory = (typeof FORECAST_CATEGORIES)[number];

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email address is required'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
});

export const createLeadSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(120),
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  email: z.string().trim().email('Valid email is required').max(255),
  phone: z.string().trim().max(40).optional().nullable(),
  companyName: z.string().trim().min(1, 'Company name is required').max(200),
  jobTitle: z.string().trim().max(150).optional().nullable(),
  source: z.string().trim().min(1).max(80).default('manual'),
  status: z.enum(LEAD_STATUSES).default('new'),
  consentMarketing: z.boolean().default(true),
  ownerId: z.string().uuid().optional().nullable(),
  customFields: z.record(z.unknown()).default({}),
});

export const updateLeadSchema = createLeadSchema.partial().extend({
  version: z.number().int().positive().optional(),
});

export const createCompanySchema = z.object({
  name: z.string().trim().min(1, 'Company name is required').max(200),
  domain: z.string().trim().max(255).optional().nullable(),
  industry: z.string().trim().max(120).optional().nullable(),
  employeeCount: z.number().int().min(1).max(10000000).optional().nullable(),
  annualRevenue: z.number().min(0).optional().nullable(),
  website: z.string().trim().max(255).optional().nullable(),
  ownerId: z.string().uuid().optional().nullable(),
  customFields: z.record(z.unknown()).default({}),
});

export const createContactSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(120),
  lastName: z.string().trim().min(1, 'Last name is required').max(120),
  email: z.string().trim().email('Valid email is required').max(255),
  phone: z.string().trim().max(40).optional().nullable(),
  personalPhone: z.string().trim().max(40).optional().nullable(),
  taxIdLast4: z.string().trim().regex(/^\d{4}$/, 'Must be 4 digits').optional().nullable(),
  consentEmail: z.boolean().default(true),
  consentPhone: z.boolean().default(false),
  companyId: z.string().uuid().optional().nullable(),
  roleTitle: z.string().trim().max(120).optional().nullable(),
  customFields: z.record(z.unknown()).default({}),
});

export const linkContactCompanySchema = z.object({
  companyId: z.string().uuid('Valid companyId is required'),
  roleTitle: z.string().trim().min(1, 'Role title is required').max(120),
  department: z.string().trim().max(100).optional().nullable(),
  isPrimary: z.boolean().default(false),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  relationshipNotes: z.string().trim().max(500).optional().nullable(),
});

export const createOpportunitySchema = z.object({
  title: z.string().trim().min(2, 'Opportunity title is required').max(200),
  pipelineId: z.string().uuid().optional(),
  stageId: z.string().uuid().optional(),
  primaryCompanyId: z.string().uuid('Primary company is required'),
  primaryContactId: z.string().uuid().optional().nullable(),
  amount: z.number().min(0, 'Amount must be non-negative'),
  currency: z.string().trim().length(3).default('USD'),
  probability: z.number().min(0).max(100).optional(),
  forecastCategory: z.enum(FORECAST_CATEGORIES).default('pipeline'),
  expectedCloseDate: z.string().min(4, 'Expected close date is required'),
  marginPct: z.number().min(0).max(100).optional().nullable(),
  discountFloor: z.number().min(0).max(100).optional().nullable(),
  executiveNotes: z.string().max(2000).optional().nullable(),
  customFields: z.record(z.unknown()).default({}),
});

export const transitionStageSchema = z.object({
  stageId: z.string().uuid('Target stageId is required'),
  version: z.number().int().positive('Version is required for optimistic concurrency'),
  reason: z.string().trim().max(500).optional(),
});

export const opportunityTeamMemberSchema = z.object({
  userId: z.string().uuid('Valid userId is required'),
  teamRole: z.enum([
    'lead_ae',
    'solutions_engineer',
    'executive_sponsor',
    'customer_success',
    'deal_desk',
  ]),
  splitPct: z.number().min(0).max(100),
  accessLevel: z.enum(['read', 'read_write']).default('read_write'),
});

export const createActivitySchema = z.object({
  entityType: z.enum(['lead', 'contact', 'company', 'opportunity']),
  entityId: z.string().uuid(),
  type: z.enum(ACTIVITY_TYPES),
  subject: z.string().trim().min(1, 'Subject is required').max(200),
  body: z.string().trim().max(5000).default(''),
  dueAt: z.string().optional().nullable(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).default('medium'),
  status: z.enum(['open', 'in_progress', 'completed', 'cancelled']).default('open'),
});

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(2).max(150),
  description: z.string().trim().max(500).default(''),
  isActive: z.boolean().default(true),
  triggerEvent: z.enum([
    'lead.created',
    'lead.scored',
    'lead.qualified',
    'opportunity.created',
    'opportunity.stage_changed',
    'activity.overdue',
    'webhook.received',
  ]),
  conditions: z.array(
    z.object({
      field: z.string().min(1),
      operator: z.enum(['eq', 'neq', 'gte', 'lte', 'contains', 'in']),
      value: z.unknown(),
    })
  ).default([]),
  actions: z.array(
    z.object({
      type: z.enum([
        'create_task',
        'send_sandbox_email',
        'update_lead_status',
        'assign_owner_round_robin',
        'notify_webhook',
      ]),
      params: z.record(z.unknown()).default({}),
    })
  ).min(1),
  delaySeconds: z.number().int().min(0).max(86400).default(0),
  maxRetries: z.number().int().min(0).max(10).default(3),
  cooldownSeconds: z.number().int().min(0).max(86400).default(60),
});

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: unknown;
  };
}

export interface ApiSuccessResponse<T> {
  data: T;
  meta?: {
    requestId: string;
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}
