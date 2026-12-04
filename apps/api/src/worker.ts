import { getDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { logError, logInfo } from './logger';
import { startAutomationWorker, stopAutomationWorker } from './services/automationEngine';

async function startWorkerProcess() {
  const db = getDb();
  await runMigrations(db);
  await startAutomationWorker(true);
  logInfo('ClientSphere standalone Automation Worker online');

  const shutdown = async (signal: string) => {
    logInfo('Worker shutting down gracefully', { signal });
    await stopAutomationWorker();
    await db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startWorkerProcess().catch((err) => {
  logError('Worker failed to start', err);
  process.exit(1);
});
