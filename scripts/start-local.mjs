import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const pythonExe =
  process.env.PYTHON_EXE ||
  'C:\\Users\\DELL\\AppData\\Local\\Programs\\Python\\Python312\\python.exe';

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

const procs = [];

function launch(name, cmd, args, cwd, env = {}) {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${name}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${name}] ${d}`));
  child.on('exit', (code) => {
    console.log(`[${name}] exited with code ${code}`);
  });
  procs.push(child);
  return child;
}

console.log('Starting ClientSphere local stack on http://localhost:3000 ...');
launch(
  'intelligence',
  pythonExe,
  ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8000'],
  path.join(rootDir, 'apps', 'intelligence')
);
launch('api', process.execPath, ['dist/server.js'], path.join(rootDir, 'apps', 'api'), {
  PORT: '4000',
  INTELLIGENCE_URL: 'http://127.0.0.1:8000',
  DATABASE_URL: 'pglite://../../.data/pgdata',
});
launch(
  'web',
  process.execPath,
  [path.join(rootDir, 'apps', 'web', '.next', 'standalone', 'apps', 'web', 'server.js')],
  path.join(rootDir, 'apps', 'web'),
  {
    PORT: '3000',
    HOSTNAME: '0.0.0.0',
    API_INTERNAL_URL: 'http://127.0.0.1:4000',
    NEXT_PUBLIC_API_URL: 'http://localhost:4000',
  }
);

function shutdown() {
  for (const p of procs) {
    try {
      p.kill();
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
