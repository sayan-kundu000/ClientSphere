import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

export const config = {
  port: Number(process.env.PORT || 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  databaseUrl: process.env.DATABASE_URL || 'pglite://../../.data/pgdata',
  pgSsl: process.env.PG_SSL === 'true',
  redisUrl: process.env.REDIS_URL || '',
  queueDriver: process.env.QUEUE_DRIVER || 'auto',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'clientsphere-dev-access-secret-key-min-32-chars',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'clientsphere-dev-refresh-secret-key-min-32-chars',
  jwtAccessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  webhookSigningSecret: process.env.WEBHOOK_SIGNING_SECRET || 'clientsphere-webhook-hmac-secret-dev',
  externalLeadCaptureKey: process.env.EXTERNAL_LEAD_CAPTURE_KEY || 'cs_live_demo_capture_key_change_me',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  intelligenceUrl: process.env.INTELLIGENCE_URL || 'http://127.0.0.1:8000',
  intelligenceServiceToken: process.env.INTELLIGENCE_SERVICE_TOKEN || 'replace-with-internal-service-token-dev',
  enableEmbeddedWorker: process.env.ENABLE_EMBEDDED_WORKER !== 'false',
};
