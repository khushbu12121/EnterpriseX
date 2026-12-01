import type { Request, Response, NextFunction } from 'express';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

// Translate known Postgres errors into safe API errors (no SQL / stack traces leak to clients)
function fromPg(err: any): AppError | null {
  if (!err || typeof err.code !== 'string') return null;
  switch (err.code) {
    case '23505': return new AppError(409, 'DUPLICATE', 'A record with the same unique value already exists', { constraint: err.constraint });
    case '23503': return new AppError(422, 'REFERENCE_ERROR', 'Referenced record does not exist or is still in use', { constraint: err.constraint });
    case '23514': return new AppError(422, 'CONSTRAINT_VIOLATION', err.message?.startsWith('Journal entry') ? err.message : 'Data violates a business constraint', { constraint: err.constraint });
    case '22P02': return new AppError(400, 'VALIDATION_ERROR', 'Invalid input format');
    case '40001': case '40P01': return new AppError(409, 'CONCURRENCY_CONFLICT', 'Concurrent update detected, please retry');
    default: return null;
  }
}

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` }, requestId: req.requestId });
}

export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err?.type === 'entity.parse.failed') err = new AppError(400, 'VALIDATION_ERROR', 'Malformed JSON body');
  const appErr = err instanceof AppError ? err : fromPg(err);
  if (appErr) {
    if (appErr.status >= 500) logger.error('app_error', { requestId: req.requestId, code: appErr.code });
    return res.status(appErr.status).json({
      success: false,
      error: { code: appErr.code, message: appErr.message, ...(appErr.details ? { details: appErr.details } : {}) },
      requestId: req.requestId,
    });
  }
  logger.error('unhandled_error', { requestId: req.requestId, message: err?.message, stack: err?.stack });
  res.status(500).json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' }, requestId: req.requestId });
}
