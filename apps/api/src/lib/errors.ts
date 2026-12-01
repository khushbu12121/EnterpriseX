export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new AppError(400, 'VALIDATION_ERROR', msg, details);
export const unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg);
export const forbidden = (msg = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', msg);
export const notFound = (entity: string) => new AppError(404, 'NOT_FOUND', `${entity} not found`);
export const conflict = (msg: string, details?: unknown) => new AppError(409, 'CONFLICT', msg, details);
export const businessRule = (msg: string, details?: unknown) => new AppError(422, 'BUSINESS_RULE_VIOLATION', msg, details);
export const invalidTransition = (entity: string, from: string, to: string) =>
  new AppError(409, 'INVALID_STATE_TRANSITION', `${entity} cannot move from ${from} to ${to}`, { from, to });
