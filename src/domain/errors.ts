export class DomainError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export { DomainError as DomainActionError };

export function validationError(message: string, details?: unknown): DomainError {
  return new DomainError(400, 'VALIDATION_ERROR', message, details);
}

export function unauthorizedError(message: string): DomainError {
  return new DomainError(401, 'UNAUTHORIZED', message);
}

export function forbiddenError(code: string, message: string): DomainError {
  return new DomainError(403, code, message);
}

export function notFoundError(message: string): DomainError {
  return new DomainError(404, 'NOT_FOUND', message);
}

export function conflictError(code: string, message: string): DomainError {
  return new DomainError(409, code, message);
}
