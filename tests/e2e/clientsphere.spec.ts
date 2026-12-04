import { test, expect } from '@playwright/test';

test.describe('ClientSphere End-to-End Enterprise CRM Suite', () => {
  test('authenticates as admin, explores dashboard, M2M contacts, pipeline Kanban, CSV import & automation loop guard', async ({
    page,
  }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'ClientSphere' })).toBeVisible();

    // 1. Sign in via synthetic Admin persona
    await page.getByRole('button', { name: /Alex Rivera/i }).click();
    await page.waitForURL('**/dashboard');
    await expect(page.getByText('Revenue Command Center')).toBeVisible();
    await expect(page.getByText('Pipeline Stage Distribution')).toBeVisible();

    // 2. Navigate to Contacts & verify M2M Contact 360 profile + Audited PII reveal
    await page.getByRole('link', { name: /Contacts \(M2M\)/i }).click();
    await page.waitForURL('**/contacts');
    await page.getByRole('link', { name: /Elena Vance/i }).first().click();
    await page.waitForURL('**/contacts/**');
    await expect(page.getByText(/Many-to-Many Company Affiliations/i)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Northstar Robotics Inc.' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Quantum Logistics Group' })).toBeVisible();

    // Reveal sensitive PII
    await page.getByRole('button', { name: /Reveal Sensitive PII/i }).click();
    await expect(page.getByText(/SENSITIVE_DATA_ACCESS logged/i)).toBeVisible();

    // 3. Pipeline Kanban & Opportunity Team Collaboration
    await page.getByRole('link', { name: /Sales Pipeline/i }).click();
    await page.waitForURL('**/pipeline');
    await expect(page.getByText('Sales Pipeline Kanban')).toBeVisible();
    await page.getByRole('link', { name: /Northstar Robotics Global CRM Rollout/i }).click();
    await page.waitForURL('**/opportunities/**');
    await expect(page.getByText(/Collaborative Opportunity Team/i)).toBeVisible();

    // 4. CSV Import Wizard via FastAPI Intelligence
    await page.getByRole('link', { name: /CSV Import & Dedup/i }).click();
    await page.waitForURL('**/imports');
    await page.getByRole('button', { name: /Step 1: Validate & Detect Duplicates/i }).click();
    await expect(page.getByText('Validation Errors')).toBeVisible();
    await expect(page.getByText('Duplicate Candidates Detected')).toBeVisible();

    // 5. Workflow Automation Loop Safeguard
    await page.getByRole('link', { name: /Workflow Engine/i }).click();
    await page.waitForURL('**/automations');
    await page.getByRole('button', { name: /Test Loop Safeguard/i }).click();
    await expect(page.getByText(/Loop depth & cycle safeguard intercepted/i)).toBeVisible();

    // 6. FastAPI Sales Intelligence & Forecasting
    await page.getByRole('link', { name: /Sales Intelligence/i }).click();
    await page.waitForURL('**/intelligence');
    await expect(page.getByText('Sales Velocity Breakdown')).toBeVisible();
    await expect(page.getByText('Documented Calculation Assumptions')).toBeVisible();
  });
});
