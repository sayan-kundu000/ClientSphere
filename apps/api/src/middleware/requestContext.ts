import { NextFunction, Request, Response } from 'express';
import crypto from 'crypto';
import { ZodError } from 'zod';
import { logError, logInfo } from '../logger';

export const apiMetrics = {
  requestsTotal: 0,
  status2xx: 0,
  status4xx: 0,
  status5xx: 0,
  totalLatencyMs: 0,
};

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = (req.headers['x-request-id'] as string) || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = performance.now();
  apiMetrics.requestsTotal += 1;

  res.on('finish', () => {
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    apiMetrics.totalLatencyMs += durationMs;
    if (res.statusCode >= 500) apiMetrics.status5xx += 1;
    else if (res.statusCode >= 400) apiMetrics.status4xx += 1;
    else apiMetrics.status2xx += 1;

    if (req.path !== '/health') {
      logInfo('http_request', {
        requestId,
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        durationMs,
        userId: req.user?.userId,
        role: req.user?.role,
      });
    }
  });

  next();
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const requestId = req.requestId || 'unknown';

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        requestId,
        ...(err.details ? { details: err.details } : {}),
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request payload failed validation',
        requestId,
        details: err.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    });
    return;
  }

  // Handle Postgres unique / foreign key violations safely without leaking schema internals
  const pgCode = (err as any)?.code;
  if (pgCode === '23505') {
    res.status(409).json({
      error: {
        code: 'DUPLICATE_CONFLICT',
        message: 'A record with the same unique identifier already exists.',
        requestId,
      },
    });
    return;
  }
  if (pgCode === '23503') {
    res.status(400).json({
      error: {
        code: 'REFERENTIAL_INTEGRITY_ERROR',
        message: 'Referenced parent record does not exist or cannot be removed while referenced.',
        requestId,
      },
    });
    return;
  }

  logError('Unhandled API error', err, { requestId, method: req.method, path: req.path });
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred. Please reference the requestId with support.',
      requestId,
    },
  });
}
