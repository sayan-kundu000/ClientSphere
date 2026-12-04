import { DbAdapter, getDb } from './pool';
import { runMigrations } from './migrate';
import { hashPassword, normalizeCompanyName, normalizeEmail, normalizePhone } from '../utils/crypto';
import { logInfo } from '../logger';

export const SEED_IDS = {
  org: '10000000-0000-4000-8000-000000000001',
  teamNorth: '20000000-0000-4000-8000-000000000001',
  teamWest: '20000000-0000-4000-8000-000000000002',
  adminUser: '30000000-0000-4000-8000-000000000001',
  managerUser: '30000000-0000-4000-8000-000000000002',
  repMaya: '30000000-0000-4000-8000-000000000003',
  repJordan: '30000000-0000-4000-8000-000000000004',
  marketingUser: '30000000-0000-4000-8000-000000000005',
  supportUser: '30000000-0000-4000-8000-000000000006',
  pipeline: '40000000-0000-4000-8000-000000000001',
  stageDiscovery: '41000000-0000-4000-8000-000000000001',
  stageQualified: '41000000-0000-4000-8000-000000000002',
  stageProposal: '41000000-0000-4000-8000-000000000003',
  stageNegotiation: '41000000-0000-4000-8000-000000000004',
  stageWon: '41000000-0000-4000-8000-000000000005',
  stageLost: '41000000-0000-4000-8000-000000000006',
};

export async function seedDatabase(db: DbAdapter = getDb()): Promise<void> {
  await runMigrations(db);

  const existingOrg = await db.query('SELECT id FROM organizations WHERE id = $1', [SEED_IDS.org]);
  if (existingOrg.rows.length > 0) {
    return;
  }

  const demoPassHash = hashPassword('DemoPass123!');

  await db.withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO organizations (id, name, slug, plan, settings)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        SEED_IDS.org,
        'ClientSphere Enterprise',
        'clientsphere-enterprise',
        'enterprise',
        JSON.stringify({ currency: 'USD', timezone: 'UTC', fiscalYearStartMonth: 1 }),
      ]
    );

    await tx.query(
      `INSERT INTO teams (id, org_id, name, region) VALUES
       ($1, $3, 'Enterprise North', 'North America East'),
       ($2, $3, 'Growth West', 'North America West')`,
      [SEED_IDS.teamNorth, SEED_IDS.teamWest, SEED_IDS.org]
    );

    await tx.query(
      `INSERT INTO users (id, org_id, team_id, email, password_hash, full_name, role, is_active, round_robin_weight)
       VALUES
       ($1, $7, $8, 'admin@clientsphere.demo', $10, 'Alex Rivera', 'crm_admin', TRUE, 1),
       ($2, $7, $8, 'manager@clientsphere.demo', $10, 'Sarah Chen', 'sales_manager', TRUE, 1),
       ($3, $7, $8, 'rep@clientsphere.demo', $10, 'Maya Lin', 'sales_rep', TRUE, 2),
       ($4, $7, $9, 'jordan@clientsphere.demo', $10, 'Jordan Park', 'sales_rep', TRUE, 1),
       ($5, $7, $8, 'marketing@clientsphere.demo', $10, 'Nadia Patel', 'marketing_user', TRUE, 1),
       ($6, $7, $9, 'support@clientsphere.demo', $10, 'Marcus Brooks', 'support_user', TRUE, 1)`,
      [
        SEED_IDS.adminUser,
        SEED_IDS.managerUser,
        SEED_IDS.repMaya,
        SEED_IDS.repJordan,
        SEED_IDS.marketingUser,
        SEED_IDS.supportUser,
        SEED_IDS.org,
        SEED_IDS.teamNorth,
        SEED_IDS.teamWest,
        demoPassHash,
      ]
    );

    await tx.query('UPDATE teams SET manager_id = $1 WHERE id = $2', [SEED_IDS.managerUser, SEED_IDS.teamNorth]);

    await tx.query(
      `INSERT INTO pipelines (id, org_id, name, is_default)
       VALUES ($1, $2, 'Enterprise Revenue Pipeline', TRUE)`,
      [SEED_IDS.pipeline, SEED_IDS.org]
    );

    await tx.query(
      `INSERT INTO pipeline_stages (id, org_id, pipeline_id, name, slug, position, default_probability, forecast_category, is_closed_won, is_closed_lost, sla_days)
       VALUES
       ($1, $7, $8, 'Discovery', 'discovery', 1, 20, 'pipeline', FALSE, FALSE, 14),
       ($2, $7, $8, 'Solution Qualified', 'solution_qualified', 2, 40, 'pipeline', FALSE, FALSE, 14),
       ($3, $7, $8, 'Proposal & Security Review', 'proposal_review', 3, 65, 'best_case', FALSE, FALSE, 21),
       ($4, $7, $8, 'Negotiation & Legal', 'negotiation', 4, 85, 'commit', FALSE, FALSE, 14),
       ($5, $7, $8, 'Closed Won', 'closed_won', 5, 100, 'closed', TRUE, FALSE, 0),
       ($6, $7, $8, 'Closed Lost', 'closed_lost', 6, 0, 'omitted', FALSE, TRUE, 0)`,
      [
        SEED_IDS.stageDiscovery,
        SEED_IDS.stageQualified,
        SEED_IDS.stageProposal,
        SEED_IDS.stageNegotiation,
        SEED_IDS.stageWon,
        SEED_IDS.stageLost,
        SEED_IDS.org,
        SEED_IDS.pipeline,
      ]
    );

    // Companies
    const companies = [
      {
        id: '50000000-0000-4000-8000-000000000001',
        name: 'Northstar Robotics Inc.',
        domain: 'northstar-robotics.com',
        industry: 'Industrial Automation',
        employees: 650,
        revenue: 85000000,
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '50000000-0000-4000-8000-000000000002',
        name: 'Quantum Logistics Group',
        domain: 'quantumlogistics.io',
        industry: 'Supply Chain & Freight',
        employees: 1200,
        revenue: 210000000,
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '50000000-0000-4000-8000-000000000003',
        name: 'Apex Health Systems',
        domain: 'apexhealth.org',
        industry: 'Healthcare Technology',
        employees: 420,
        revenue: 48000000,
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '50000000-0000-4000-8000-000000000004',
        name: 'Helios Clean Energy',
        domain: 'heliosenergy.co',
        industry: 'Renewable Grid Software',
        employees: 310,
        revenue: 36000000,
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '50000000-0000-4000-8000-000000000005',
        name: 'Meridian FinTech Labs',
        domain: 'meridianfintech.com',
        industry: 'Enterprise Payments',
        employees: 890,
        revenue: 142000000,
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
    ];

    for (const c of companies) {
      await tx.query(
        `INSERT INTO companies (id, org_id, owner_id, team_id, name, normalized_name, domain, normalized_domain, industry, employee_count, annual_revenue, website, dedup_key, custom_fields)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [
          c.id,
          SEED_IDS.org,
          c.owner,
          c.team,
          c.name,
          normalizeCompanyName(c.name),
          c.domain,
          c.domain.toLowerCase(),
          c.industry,
          c.employees,
          c.revenue,
          `https://${c.domain}`,
          `domain:${c.domain.toLowerCase()}`,
          JSON.stringify({ tier: c.employees > 500 ? 'Enterprise' : 'Mid-Market', region: c.team === SEED_IDS.teamNorth ? 'East' : 'West' }),
        ]
      );
    }

    // Contacts (including sensitive masked fields for RBAC testing)
    const contacts = [
      {
        id: '60000000-0000-4000-8000-000000000001',
        firstName: 'Elena',
        lastName: 'Vance',
        email: 'elena.vance@northstar-robotics.com',
        phone: '+14155550101',
        personalPhone: '+14155559901',
        taxIdLast4: '4821',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '60000000-0000-4000-8000-000000000002',
        firstName: 'David',
        lastName: 'Kowalski',
        email: 'd.kowalski@quantumlogistics.io',
        phone: '+13125550142',
        personalPhone: '+13125558842',
        taxIdLast4: '7310',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '60000000-0000-4000-8000-000000000003',
        firstName: 'Priya',
        lastName: 'Nair',
        email: 'priya.nair@apexhealth.org',
        phone: '+12065550173',
        personalPhone: '+12065557773',
        taxIdLast4: '1904',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '60000000-0000-4000-8000-000000000004',
        firstName: 'Lucas',
        lastName: 'Moreno',
        email: 'lmoreno@heliosenergy.co',
        phone: '+15125550188',
        personalPhone: '+15125556688',
        taxIdLast4: '6532',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '60000000-0000-4000-8000-000000000005',
        firstName: 'Hannah',
        lastName: 'Albright',
        email: 'halbright@meridianfintech.com',
        phone: '+16465550199',
        personalPhone: '+16465555599',
        taxIdLast4: '9201',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
    ];

    for (const ct of contacts) {
      await tx.query(
        `INSERT INTO contacts (id, org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, personal_phone, tax_id_last4, consent_email, consent_phone, consent_ip, dedup_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, TRUE, TRUE, '192.0.2.10', $13)`,
        [
          ct.id,
          SEED_IDS.org,
          ct.owner,
          ct.team,
          ct.firstName,
          ct.lastName,
          ct.email,
          normalizeEmail(ct.email),
          ct.phone,
          normalizePhone(ct.phone),
          ct.personalPhone,
          ct.taxIdLast4,
          `email:${normalizeEmail(ct.email)}`,
        ]
      );
    }

    // M2M Contact-Company Affiliations (Elena Vance belongs to BOTH Northstar Robotics AND Quantum Logistics!)
    await tx.query(
      `INSERT INTO contact_companies (org_id, contact_id, company_id, role_title, department, is_primary, start_date, is_active, relationship_notes)
       VALUES
       ($1, '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'VP of Revenue Operations', 'Operations', TRUE, '2023-03-01', TRUE, 'Primary executive sponsor for Northstar'),
       ($1, '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000002', 'Board Technical Advisor', 'Advisory Board', FALSE, '2025-01-15', TRUE, 'Cross-portfolio advisor at Quantum Logistics'),
       ($1, '60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', 'Chief Information Officer', 'IT', TRUE, '2022-06-01', TRUE, 'Procurement decision maker'),
       ($1, '60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', 'Director of Clinical Operations', 'Clinical Systems', TRUE, '2024-02-01', TRUE, 'Champion for CRM consolidation'),
       ($1, '60000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000004', 'Head of Commercial Partnerships', 'Revenue', TRUE, '2024-09-10', TRUE, 'Evaluated API integration options'),
       ($1, '60000000-0000-4000-8000-000000000005', '50000000-0000-4000-8000-000000000005', 'SVP of Enterprise Sales', 'Sales', TRUE, '2021-11-01', TRUE, 'Multi-year enterprise expansion buyer'),
       ($1, '60000000-0000-4000-8000-000000000005', '50000000-0000-4000-8000-000000000001', 'Strategic Steering Member', 'Partnerships', FALSE, '2025-06-01', TRUE, 'Joint automation committee')`,
      [SEED_IDS.org]
    );

    // Leads with explainable scores
    const leads = [
      {
        id: '70000000-0000-4000-8000-000000000001',
        firstName: 'Liam',
        lastName: 'Thorne',
        email: 'l.thorne@vanguard-aero.com',
        phone: '+14045550111',
        company: 'Vanguard Aerospace',
        title: 'VP of Global Sales',
        source: 'demo_request',
        status: 'qualified',
        score: 94,
        tier: 'hot',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '70000000-0000-4000-8000-000000000002',
        firstName: 'Sofia',
        lastName: 'Reyes',
        email: 'sofia.reyes@cobaltbio.io',
        phone: '+16175550122',
        company: 'Cobalt BioLabs',
        title: 'Director of Commercial Ops',
        source: 'referral',
        status: 'contacted',
        score: 86,
        tier: 'hot',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
      {
        id: '70000000-0000-4000-8000-000000000003',
        firstName: 'Devon',
        lastName: 'Kerr',
        email: 'dkerr@auroraretail.com',
        phone: '+13035550133',
        company: 'Aurora Retail Networks',
        title: 'IT Systems Manager',
        source: 'web_lead_capture',
        status: 'new',
        score: 73,
        tier: 'hot',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '70000000-0000-4000-8000-000000000004',
        firstName: 'Nora',
        lastName: 'Lindqvist',
        email: 'nora@nordicfreight.se',
        phone: '+14155550144',
        company: 'Nordic Freight Systems',
        title: 'Head of Partnerships',
        source: 'webinar',
        status: 'new',
        score: 64,
        tier: 'warm',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
      },
      {
        id: '70000000-0000-4000-8000-000000000005',
        firstName: 'Ethan',
        lastName: 'Cole',
        email: 'ethancole99@gmail.com',
        phone: '+19175550155',
        company: 'Cole Advisory',
        title: 'Consultant',
        source: 'csv_import',
        status: 'new',
        score: 38,
        tier: 'cold',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
      },
    ];

    for (const ld of leads) {
      const factors = [
        { factor: 'job_seniority', raw_value: ld.title, weight: 25, points: ld.score > 80 ? 25 : 15, explanation: `Evaluated title '${ld.title}'` },
        { factor: 'domain_quality', raw_value: ld.email.split('@')[1], weight: 20, points: ld.email.endsWith('gmail.com') ? 5 : 20, explanation: 'Domain trust score' },
        { factor: 'source_intent', raw_value: ld.source, weight: 25, points: Math.round(ld.score * 0.25), explanation: `Channel intent for ${ld.source}` },
        { factor: 'profile_completeness', raw_value: '6/6 fields', weight: 15, points: 15, explanation: 'All contact & firmographic fields populated' },
        { factor: 'consent_and_fit', raw_value: 'opt-in=true', weight: 15, points: 14, explanation: 'Consent verified and target ICP matched' },
      ];
      await tx.query(
        `INSERT INTO leads (id, org_id, owner_id, team_id, first_name, last_name, email, normalized_email, phone, normalized_phone, company_name, normalized_company, job_title, source, status, score, score_tier, score_factors, dedup_key, consent_marketing)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, TRUE)`,
        [
          ld.id,
          SEED_IDS.org,
          ld.owner,
          ld.team,
          ld.firstName,
          ld.lastName,
          ld.email,
          normalizeEmail(ld.email),
          ld.phone,
          normalizePhone(ld.phone),
          ld.company,
          normalizeCompanyName(ld.company),
          ld.title,
          ld.source,
          ld.status,
          ld.score,
          ld.tier,
          JSON.stringify(factors),
          `email:${normalizeEmail(ld.email)}`,
        ]
      );
    }

    // Opportunities across stages + collaborative teams
    const opps = [
      {
        id: '80000000-0000-4000-8000-000000000001',
        title: 'Northstar Robotics Global CRM Rollout',
        stage: SEED_IDS.stageNegotiation,
        company: '50000000-0000-4000-8000-000000000001',
        contact: '60000000-0000-4000-8000-000000000001',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
        amount: 145000,
        probability: 85,
        forecast: 'commit',
        closeDate: '2026-12-22',
        closedAt: null,
        marginPct: 76.5,
        discountFloor: 12,
        notes: 'CFO approved multi-year payment schedule; legal finalizing DPA.',
      },
      {
        id: '80000000-0000-4000-8000-000000000002',
        title: 'Quantum Logistics Multi-Region Automation',
        stage: SEED_IDS.stageProposal,
        company: '50000000-0000-4000-8000-000000000002',
        contact: '60000000-0000-4000-8000-000000000002',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
        amount: 210000,
        probability: 65,
        forecast: 'best_case',
        closeDate: '2027-01-18',
        closedAt: null,
        marginPct: 74.0,
        discountFloor: 15,
        notes: 'Elena Vance supporting security review from advisory board.',
      },
      {
        id: '80000000-0000-4000-8000-000000000003',
        title: 'Apex Health Patient Portal Integration',
        stage: SEED_IDS.stageQualified,
        company: '50000000-0000-4000-8000-000000000003',
        contact: '60000000-0000-4000-8000-000000000003',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
        amount: 92000,
        probability: 40,
        forecast: 'pipeline',
        closeDate: '2027-02-05',
        closedAt: null,
        marginPct: 71.0,
        discountFloor: 10,
        notes: 'Requires sandbox HIPAA compliance documentation.',
      },
      {
        id: '80000000-0000-4000-8000-000000000004',
        title: 'Helios Clean Energy Partner Telemetry',
        stage: SEED_IDS.stageDiscovery,
        company: '50000000-0000-4000-8000-000000000004',
        contact: '60000000-0000-4000-8000-000000000004',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
        amount: 68000,
        probability: 20,
        forecast: 'pipeline',
        closeDate: '2027-02-24',
        closedAt: null,
        marginPct: 69.5,
        discountFloor: 8,
        notes: 'Initial technical scoping scheduled.',
      },
      {
        id: '80000000-0000-4000-8000-000000000005',
        title: 'Meridian FinTech Core Pipeline Expansion',
        stage: SEED_IDS.stageWon,
        company: '50000000-0000-4000-8000-000000000005',
        contact: '60000000-0000-4000-8000-000000000005',
        owner: SEED_IDS.repMaya,
        team: SEED_IDS.teamNorth,
        amount: 120000,
        probability: 100,
        forecast: 'closed',
        closeDate: '2026-11-28',
        closedAt: '2026-11-28T16:00:00Z',
        marginPct: 80.0,
        discountFloor: 5,
        notes: 'Signed 24-month enterprise license.',
      },
      {
        id: '80000000-0000-4000-8000-000000000006',
        title: 'Apex Legacy Analytics Replacement',
        stage: SEED_IDS.stageLost,
        company: '50000000-0000-4000-8000-000000000003',
        contact: '60000000-0000-4000-8000-000000000003',
        owner: SEED_IDS.repJordan,
        team: SEED_IDS.teamWest,
        amount: 55000,
        probability: 0,
        forecast: 'omitted',
        closeDate: '2026-11-18',
        closedAt: '2026-11-18T12:00:00Z',
        marginPct: 65.0,
        discountFloor: 15,
        notes: 'Deferred until Q3 budget cycle.',
      },
    ];

    for (const op of opps) {
      await tx.query(
        `INSERT INTO opportunities (id, org_id, pipeline_id, stage_id, primary_company_id, primary_contact_id, owner_id, team_id, title, amount, currency, probability, forecast_category, expected_close_date, closed_at, margin_pct, discount_floor, executive_notes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'USD', $11, $12, $13, $14, $15, $16, $17, NOW() - INTERVAL '26 days')`,
        [
          op.id,
          SEED_IDS.org,
          SEED_IDS.pipeline,
          op.stage,
          op.company,
          op.contact,
          op.owner,
          op.team,
          op.title,
          op.amount,
          op.probability,
          op.forecast,
          op.closeDate,
          op.closedAt,
          op.marginPct,
          op.discountFloor,
          op.notes,
        ]
      );
    }

    // Collaborative Opportunity Teams (Jordan from West collaborates on Maya's Northstar & Quantum deals!)
    await tx.query(
      `INSERT INTO opportunity_team_members (org_id, opportunity_id, user_id, team_role, split_pct, access_level)
       VALUES
       ($1, '80000000-0000-4000-8000-000000000001', $2, 'lead_ae', 70, 'read_write'),
       ($1, '80000000-0000-4000-8000-000000000001', $3, 'solutions_engineer', 30, 'read_write'),
       ($1, '80000000-0000-4000-8000-000000000002', $2, 'lead_ae', 80, 'read_write'),
       ($1, '80000000-0000-4000-8000-000000000002', $4, 'executive_sponsor', 20, 'read'),
       ($1, '80000000-0000-4000-8000-000000000003', $3, 'lead_ae', 100, 'read_write')`,
      [SEED_IDS.org, SEED_IDS.repMaya, SEED_IDS.repJordan, SEED_IDS.managerUser]
    );

    await tx.query(
      `INSERT INTO opportunity_contacts (org_id, opportunity_id, contact_id, stakeholder_role, is_primary)
       VALUES
       ($1, '80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', 'decision_maker', TRUE),
       ($1, '80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000005', 'influencer', FALSE),
       ($1, '80000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002', 'decision_maker', TRUE),
       ($1, '80000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000001', 'champion', FALSE)`,
      [SEED_IDS.org]
    );

    // Activities & Tasks
    await tx.query(
      `INSERT INTO activities (org_id, entity_type, entity_id, opportunity_id, contact_id, company_id, actor_id, assigned_to_id, type, subject, body, due_at, priority, status)
       VALUES
       ($1, 'opportunity', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', $2, $2, 'call', 'Executive DPA Alignment Call', 'Reviewed SOC2 addendum and multi-year pricing terms with Elena.', NOW() - INTERVAL '1 day', 'high', 'completed'),
       ($1, 'opportunity', '80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', $2, $3, 'task', 'Prepare Final Order Form & Legal Redlines', 'Deliver clean PDF order form before Friday close window.', NOW() + INTERVAL '2 days', 'urgent', 'open'),
       ($1, 'opportunity', '80000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000002', '60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', $2, $2, 'meeting', 'Architecture Deep Dive with Quantum IT', 'Walked through webhook idempotency and multi-region PostgreSQL setup.', NOW() - INTERVAL '2 days', 'medium', 'completed'),
       ($1, 'contact', '60000000-0000-4000-8000-000000000003', NULL, '60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', $3, $3, 'email', 'Sent HIPAA Sandbox Compliance Pack', 'Shared technical architecture brief and encryption overview.', NOW() - INTERVAL '4 hours', 'medium', 'completed')`,
      [SEED_IDS.org, SEED_IDS.repMaya, SEED_IDS.repJordan]
    );

    // Custom Field Definitions & Sharing Rules
    await tx.query(
      `INSERT INTO custom_field_definitions (org_id, entity_type, field_key, label, field_type, options, is_required, is_sensitive)
       VALUES
       ($1, 'company', 'tier', 'Account Tier', 'select', '["Enterprise","Mid-Market","Growth"]', FALSE, FALSE),
       ($1, 'opportunity', 'deployment_model', 'Deployment Model', 'select', '["Multi-Tenant Cloud","Dedicated VPC","Hybrid"]', FALSE, FALSE),
       ($1, 'lead', 'erp_system', 'Current ERP / CRM', 'text', '[]', FALSE, FALSE)`,
      [SEED_IDS.org]
    );

    await tx.query(
      `INSERT INTO sharing_rules (org_id, entity_type, source_team_id, target_team_id, target_role, access_level, description)
       VALUES
       ($1, 'company', $2, $3, 'sales_rep', 'read', 'Allow West reps to view North enterprise parent companies for cross-sell awareness'),
       ($1, 'contact', $2, $3, 'support_user', 'read', 'Support team read access across North America accounts')`,
      [SEED_IDS.org, SEED_IDS.teamNorth, SEED_IDS.teamWest]
    );

    // Automation Rules (Assessment 07)
    await tx.query(
      `INSERT INTO automation_rules (id, org_id, name, description, is_active, trigger_event, conditions, actions, delay_seconds, max_retries, cooldown_seconds, created_by)
       VALUES
       ('90000000-0000-4000-8000-000000000001', $1, 'Hot Lead Immediate Follow-up Task', 'Auto-create an urgent outreach task and send welcome sandbox email when a lead scores >= 70.', TRUE, 'lead.created',
        '[{"field":"score","operator":"gte","value":70}]',
        '[{"type":"create_task","params":{"subject":"Urgent Hot Lead Outreach (<2h SLA)","priority":"urgent","dueHours":2}},{"type":"send_sandbox_email","params":{"template":"hot_lead_welcome"}}]',
        0, 3, 60, $2),
       ('90000000-0000-4000-8000-000000000002', $1, 'Negotiation Legal & Deal Desk Alert', 'Automatically notify Deal Desk and create legal review checklist when an opportunity enters Negotiation.', TRUE, 'opportunity.stage_changed',
        '[{"field":"stageSlug","operator":"eq","value":"negotiation"}]',
        '[{"type":"create_task","params":{"subject":"Deal Desk & Legal Redline Review","priority":"high","dueHours":24}}]',
        0, 3, 120, $2)`,
      [SEED_IDS.org, SEED_IDS.adminUser]
    );

    // Integrations (Assessment 08)
    await tx.query(
      `INSERT INTO integration_connections (org_id, provider, display_name, status, config, last_sync_at)
       VALUES
       ($1, 'email_sandbox', 'ClientSphere SMTP / Email Sandbox', 'connected', '{"from":"crm@clientsphere.demo","rateLimitPerMin":120}', NOW()),
       ($1, 'calendar_sandbox', 'Unified Calendar Sync Sandbox', 'connected', '{"provider":"cal-sandbox","syncWindowDays":30}', NOW()),
       ($1, 'telephony_webhook', 'CloudVoice Telephony Webhook', 'connected', '{"signatureHeader":"X-ClientSphere-Signature","replayWindowSec":300}', NOW()),
       ($1, 'web_lead_capture', 'Public Web Lead Capture Endpoint', 'connected', '{"requireConsent":true,"autoScore":true}', NOW())`,
      [SEED_IDS.org]
    );

    await tx.query(
      `INSERT INTO audit_logs (org_id, actor_id, actor_role, action, entity_type, entity_id, request_id, ip_address, changed_fields, metadata)
       VALUES
       ($1, $2, 'crm_admin', 'SYSTEM_SEED', 'organization', $3, 'seed-init-001', '127.0.0.1', '["all"]', '{"note":"Initialized ClientSphere synthetic enterprise tenant"}')`,
      [SEED_IDS.org, SEED_IDS.adminUser, SEED_IDS.org]
    );
  });

  logInfo('ClientSphere synthetic seed data initialized successfully');
}

if (require.main === module) {
  seedDatabase()
    .then(() => {
      console.log('Seed completed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
