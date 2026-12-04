import { config } from './config';
import { getDb } from './db/pool';
import { runMigrations } from './db/migrate';
import { seedDatabase } from './db/seed';
import { logError, logInfo } from './logger';
import { createApp } from './app';
import { startAutomationWorker, stopAutomationWorker } from './services/automationEngine';

async function bootstrap() {
  const db = getDb();
  await runMigrations(db);
  await seedDatabase(db);
  await startAutomationWorker(config.enableEmbeddedWorker);

  const app = createApp();
  const server = app.listen(config.port, '0.0.0.0', () => {
    logInfo('ClientSphere API server listening', {
      port: config.port,
      dbAdapter: db.kind,
      embeddedWorker: config.enableEmbeddedWorker,
    });
  });

  const shutdown = async (signal: string) => {
    logInfo('Graceful shutdown initiated', { signal });
    server.close(async () => {
      await stopAutomationWorker();
      await db.close();
      logInfo('Server and connections closed cleanly');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 8000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  logError('API bootstrap failure', err);
  process.exit(1);
});
