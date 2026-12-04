import { chromium } from '@playwright/test';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const rootDir = 'c:\\Users\\DELL\\Downloads\\xx5';
const tmpDir = path.join(rootDir, '.tmp_tour');
const clipsDir = path.join(tmpDir, 'clips');
const manifestPath = path.join(tmpDir, 'manifest.json');
const slidesUrl = pathToFileURL(path.join(rootDir, 'scripts', 'tour_slides.html')).href;
const pythonExe = 'C:\\Users\\DELL\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';

const INTEL_PORT = '18000';
const API_PORT = '14000';
const WEB_PORT = '13000';
const BASE_URL = `http://127.0.0.1:${WEB_PORT}`;

const procs = [];

function ensureWebStaticCopied() {
  const srcStatic = path.join(rootDir, 'apps', 'web', '.next', 'static');
  const dstStatic = path.join(
    rootDir,
    'apps',
    'web',
    '.next',
    'standalone',
    'apps',
    'web',
    '.next',
    'static'
  );
  if (fs.existsSync(srcStatic) && !fs.existsSync(dstStatic)) {
    fs.cpSync(srcStatic, dstStatic, { recursive: true });
  }
}

function launch(name, cmd, args, cwd, env = {}) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  procs.push(child);
  return child;
}

async function waitForUrl(url, timeoutMs = 120000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function cleanup() {
  for (const p of procs) {
    try {
      p.kill();
    } catch {}
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function smoothScroll(page, toY, durationMs = 1500) {
  await page.evaluate(
    async ({ y, ms }) => {
      const startY = window.scrollY;
      const diff = y - startY;
      const steps = 30;
      for (let i = 1; i <= steps; i++) {
        window.scrollTo(0, startY + (diff * i) / steps);
        await new Promise((r) => setTimeout(r, ms / steps));
      }
    },
    { y: toY, ms: durationMs }
  );
}

async function runSceneAction(page, chapter, context) {
  const totalMs = Math.ceil((chapter.audio_duration + 0.65) * 1000);
  const startMs = Date.now();
  const remain = () => Math.max(0, totalMs - (Date.now() - startMs));

  if (chapter.kind === 'slide') {
    await page.goto(slidesUrl, { waitUntil: 'load' });
    await page.evaluate((sid) => window.showSlide(sid), chapter.slide_id);
    await sleep(remain());
    return;
  }

  // Route scenes
  const act = chapter.action;
  if (act === 'login_tour') {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    await sleep(2600);
    // Highlight Alex Rivera (CRM Admin) demo button then sign in
    const adminBtn = page.locator('button', { hasText: /Alex Rivera|admin@clientsphere/i }).first();
    if (await adminBtn.count()) {
      await adminBtn.scrollIntoViewIfNeeded();
      await adminBtn.hover();
      await sleep(2200);
      await adminBtn.click();
    } else {
      await page.getByRole('button', { name: /Sign In/i }).click();
    }
    await page.waitForURL('**/dashboard', { timeout: 15000 }).catch(() => {});
    await sleep(remain());
    return;
  }

  await page.goto(`${BASE_URL}${chapter.path}`, { waitUntil: 'domcontentloaded' });
  await sleep(2400);

  if (act === 'dashboard_tour') {
    await smoothScroll(page, 260, 1800);
    await sleep(Math.min(4000, remain()));
    await smoothScroll(page, 0, 1400);
  } else if (act === 'leads_tour') {
    // Open explainable score modal on first lead row
    const scoreBtn = page.locator('table button').first();
    if (await scoreBtn.count()) {
      await scoreBtn.hover();
      await sleep(1500);
      await scoreBtn.click();
      await sleep(Math.min(6000, remain() / 2));
      const closeBtn = page.locator('button', { hasText: /Close/i }).first();
      if (await closeBtn.count()) await closeBtn.click();
    }
    await smoothScroll(page, 220, 1400);
  } else if (act === 'contacts_tour') {
    await sleep(2500);
    const firstContact = page.locator('table a[href^="/contacts/"]').first();
    if (await firstContact.count()) {
      await firstContact.click();
      await page.waitForURL('**/contacts/**', { timeout: 10000 }).catch(() => {});
      await sleep(3000);
      const piiBtn = page.getByRole('button', { name: /Reveal Sensitive PII/i });
      if (await piiBtn.count()) {
        await piiBtn.scrollIntoViewIfNeeded();
        await sleep(1200);
        await piiBtn.click();
        await sleep(4500);
      }
      await smoothScroll(page, 380, 1600);
    }
  } else if (act === 'companies_tour') {
    await sleep(2500);
    const firstCompany = page.locator('a[href^="/companies/"]').first();
    if (await firstCompany.count()) {
      await firstCompany.click();
      await page.waitForURL('**/companies/**', { timeout: 10000 }).catch(() => {});
      await sleep(3500);
      await smoothScroll(page, 260, 1600);
    }
  } else if (act === 'pipeline_tour') {
    await sleep(3200);
    const firstDeal = page.locator('a[href^="/opportunities/"]').first();
    if (await firstDeal.count()) {
      await firstDeal.hover();
      await sleep(1200);
      await firstDeal.click();
      await page.waitForURL('**/opportunities/**', { timeout: 10000 }).catch(() => {});
      await sleep(3500);
      await smoothScroll(page, 320, 1600);
    }
  } else if (act === 'activities_and_imports_tour') {
    await sleep(5000);
    await smoothScroll(page, 220, 1200);
    await page.goto(`${BASE_URL}/imports`, { waitUntil: 'domcontentloaded' });
    await sleep(2500);
    const previewBtn = page.getByRole('button', { name: /Step 1: Validate/i });
    if (await previewBtn.count()) {
      await previewBtn.click();
      await sleep(3800);
      await smoothScroll(page, 280, 1500);
    }
  } else if (act === 'automations_tour') {
    await sleep(3200);
    await smoothScroll(page, 320, 1800);
    const guardBtn = page.getByRole('button', { name: /Test Loop Safeguard/i });
    if (await guardBtn.count()) {
      await smoothScroll(page, 0, 1000);
      await guardBtn.hover();
      await sleep(1500);
    }
  } else if (act === 'intelligence_and_integrations_tour') {
    await sleep(4500);
    await smoothScroll(page, 260, 1500);
    await page.goto(`${BASE_URL}/integrations`, { waitUntil: 'domcontentloaded' });
    await sleep(2800);
    const webhookBtn = page.getByRole('button', { name: /Send Signed Webhook/i });
    if (await webhookBtn.count()) {
      await webhookBtn.scrollIntoViewIfNeeded();
      await webhookBtn.click();
      await sleep(3500);
    }
  } else if (act === 'admin_tour') {
    await sleep(3000);
    await smoothScroll(page, 350, 1800);
    await sleep(3000);
    await smoothScroll(page, 650, 1800);
  }

  await sleep(remain());
}

async function main() {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
  fs.mkdirSync(clipsDir, { recursive: true });
  ensureWebStaticCopied();

  launch(
    'intelligence',
    pythonExe,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', INTEL_PORT],
    path.join(rootDir, 'apps', 'intelligence')
  );
  launch('api', process.execPath, ['dist/server.js'], path.join(rootDir, 'apps', 'api'), {
    PORT: API_PORT,
    INTELLIGENCE_URL: `http://127.0.0.1:${INTEL_PORT}`,
    DATABASE_URL: 'pglite://../../.tmp_tour/pgdata-tour',
  });
  launch(
    'web',
    process.execPath,
    [path.join(rootDir, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js')],
    path.join(rootDir, 'apps', 'web'),
    {
      PORT: WEB_PORT,
      HOSTNAME: '127.0.0.1',
      API_INTERNAL_URL: `http://127.0.0.1:${API_PORT}`,
      NEXT_PUBLIC_API_URL: `http://127.0.0.1:${API_PORT}`,
    }
  );

  await waitForUrl(`http://127.0.0.1:${INTEL_PORT}/health`);
  await waitForUrl(`http://127.0.0.1:${API_PORT}/ready`);
  await waitForUrl(`${BASE_URL}/login`);
  console.log('Tour services online. Recording 14 Playwright chapters...');

  const browser = await chromium.launch({ headless: true });
  const storagePath = path.join(tmpDir, 'auth-state.json');

  try {
    for (let i = 0; i < manifest.length; i++) {
      const ch = manifest[i];
      const ctxOpts = {
        viewport: { width: 1280, height: 720 },
        recordVideo: { dir: clipsDir, size: { width: 1280, height: 720 } },
      };
      if (ch.kind === 'route' && ch.action !== 'login_tour' && fs.existsSync(storagePath)) {
        ctxOpts.storageState = storagePath;
      }

      const context = await browser.newContext(ctxOpts);
      const page = await context.newPage();
      const videoObj = page.video();

      await runSceneAction(page, ch, context);

      if (ch.action === 'login_tour') {
        await context.storageState({ path: storagePath });
      }
      await context.close();

      const recordedPath = await videoObj.path();
      const finalClipPath = path.join(clipsDir, `${ch.id}.webm`);
      if (fs.existsSync(finalClipPath)) fs.unlinkSync(finalClipPath);
      fs.renameSync(recordedPath, finalClipPath);
      ch.clip_path = finalClipPath;
      console.log(`[${i + 1}/${manifest.length}] Recorded clip -> ${ch.id}.webm (target >= ${ch.audio_duration}s)`);
    }

    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
    console.log('ALL CLIPS RECORDED CLEANLY.');
  } finally {
    await browser.close();
    cleanup();
  }
}

main().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
