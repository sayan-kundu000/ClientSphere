import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';
import { config } from './config';
import { getDb } from './db/pool';
import { apiMetrics, errorHandler, requestContextMiddleware } from './middleware/requestContext';
import { authRouter } from './routes/auth';
import { leadsRouter } from './routes/leads';
import { companiesRouter } from './routes/companies';
import { contactsRouter } from './routes/contacts';
import { opportunitiesRouter } from './routes/opportunities';
import { activitiesRouter } from './routes/activities';
import { importsRouter } from './routes/imports';
import { automationsRouter } from './routes/automations';
import { integrationsRouter } from './routes/integrations';
import { analyticsRouter } from './routes/analytics';
import { adminRouter } from './routes/admin';

export function createApp() {
  const app = express();

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(','),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(requestContextMiddleware);

  // Health, Readiness & Observability Metrics
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'clientsphere-api',
      version: '1.0.0',
      uptimeSec: Math.round(process.uptime()),
    });
  });

  app.get('/ready', async (_req, res) => {
    const dbOk = await getDb().ping();
    if (!dbOk) {
      res.status(503).json({ status: 'not_ready', database: false });
      return;
    }
    res.json({ status: 'ready', database: true, dbAdapter: getDb().kind });
  });

  app.get('/metrics', (_req, res) => {
    const avgLatency =
      apiMetrics.requestsTotal > 0
        ? Math.round((apiMetrics.totalLatencyMs / apiMetrics.requestsTotal) * 100) / 100
        : 0;
    res.json({
      service: 'clientsphere-api',
      requestsTotal: apiMetrics.requestsTotal,
      status2xx: apiMetrics.status2xx,
      status4xx: apiMetrics.status4xx,
      status5xx: apiMetrics.status5xx,
      avgLatencyMs: avgLatency,
    });
  });

  // OpenAPI / Swagger UI (Assessment 13)
  const openApiCandidates = [
    path.resolve(process.cwd(), '../../docs/api/openapi.yaml'),
    path.resolve(process.cwd(), 'docs/api/openapi.yaml'),
    path.resolve(__dirname, '../../../docs/api/openapi.yaml'),
  ];
  const openApiPath = openApiCandidates.find((p) => fs.existsSync(p));
  if (openApiPath) {
    try {
      const spec = yaml.load(fs.readFileSync(openApiPath, 'utf8')) as Record<string, unknown>;
      app.get('/openapi.json', (_req, res) => res.json(spec));
      app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(spec));
    } catch {
      // Ignore if yaml fails during partial init
    }
  }

  // Versioned REST API routes (/api/v1)
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/leads', leadsRouter);
  app.use('/api/v1/companies', companiesRouter);
  app.use('/api/v1/contacts', contactsRouter);
  app.use('/api/v1/opportunities', opportunitiesRouter);
  app.use('/api/v1/activities', activitiesRouter);
  app.use('/api/v1/imports', importsRouter);
  app.use('/api/v1/automations', automationsRouter);
  app.use('/api/v1/integrations', integrationsRouter);
  app.use('/api/v1/analytics', analyticsRouter);
  app.use('/api/v1/admin', adminRouter);

  app.use((req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: `Endpoint ${req.method} ${req.path} does not exist`,
        requestId: req.requestId,
      },
    });
  });

  app.use(errorHandler);
  return app;
}
