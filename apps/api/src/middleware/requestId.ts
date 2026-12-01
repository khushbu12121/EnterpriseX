import { randomUUID } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { logger } from '../lib/logger.js';

export function requestContext(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header('x-request-id');
  req.requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('x-request-id', req.requestId);
  const start = Date.now();
  res.on('finish', () => {
    logger.info('http_request', {
      requestId: req.requestId, method: req.method, path: req.originalUrl.split('?')[0],
      status: res.statusCode, durationMs: Date.now() - start, userId: req.user?.id,
    });
    metrics.requests++;
    if (res.statusCode >= 500) metrics.errors5xx++;
  });
  next();
}

export const metrics = { startedAt: new Date().toISOString(), requests: 0, errors5xx: 0 };
