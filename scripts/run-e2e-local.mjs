import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const pythonExe =
  process.env.PYTHON_EXE ||
  'C:\\Users\\DELL\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';

const procs = [];

function ensureWebStaticCopied() {
  const srcStatic = path.join(rootDir, 'apps', 'web', '.next', 'static');
  const dstStatic = path.join(rootDir, 'apps', 'web', '.next', 'standalone', 'apps', 'web', '.next', 'static');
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

async function waitForUrl(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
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

async function main() {
  ensureWebStaticCopied();
  launch(
    'intelligence',
    pythonExe,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
    path.join(rootDir, 'apps', 'intelligence')
  );
  launch('api', process.execPath, ['dist/server.js'], path.join(rootDir, 'apps', 'api'), {
    PORT: '4000',
    INTELLIGENCE_URL: 'http://127.0.0.1:8000',
    DATABASE_URL: 'pglite://../../.data/pgdata-e2e',
  });
  launch(
    'web',
    process.execPath,
    [path.join(rootDir, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js')],
    path.join(rootDir, 'apps', 'web'),
    {
      PORT: '3000',
      HOSTNAME: '127.0.0.1',
      API_INTERNAL_URL: 'http://127.0.0.1:4000',
      NEXT_PUBLIC_API_URL: 'http://127.0.0.1:4000',
    }
  );

  await waitForUrl('http://127.0.0.1:8000/health');
  await waitForUrl('http://127.0.0.1:4000/ready');
  await waitForUrl('http://127.0.0.1:3000/login');
  console.log('All 3 local services healthy. Launching Playwright E2E suite...');

  const pw = spawn(
    process.execPath,
    [path.join(rootDir, 'node_modules', '@playwright', 'test', 'cli.js'), 'test'],
    { cwd: rootDir, stdio: 'inherit' }
  );

  const code = await new Promise((resolve) => pw.on('exit', resolve));
  cleanup();
  process.exit(code ?? 1);
}

main().catch((err) => {
  console.error(err);
  cleanup();
  process.exit(1);
});
