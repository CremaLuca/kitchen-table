import { DomainError } from '@kitchen-table/domain';

export class AppError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(401, 'unauthorized', message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Not allowed') {
    super(403, 'forbidden', message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Not found') {
    super(404, 'not_found', message);
  }
}

export class ConflictError extends AppError {
  constructor(
    code = 'conflict',
    message = 'Resource was modified by someone else',
    details?: unknown,
  ) {
    super(409, code, message, details);
  }
}

export class ValidationError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(422, code, message, details);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(retryAfterSeconds?: number) {
    super(
      429,
      'too_many_requests',
      'Too many attempts; try again shortly',
      retryAfterSeconds === undefined ? undefined : { retryAfterSeconds },
    );
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof DomainError) return new ValidationError(err.code, err.message);
  return new AppError(500, 'internal_error', 'Internal server error');
}
