export class CrmError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "CrmError";
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toJSON(): { error: { code: string; message: string; details?: Record<string, unknown> } } {
    return { error: { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) } };
  }
}

export const badRequest = (message: string, details?: Record<string, unknown>) =>
  new CrmError(400, "BAD_REQUEST", message, details);
export const unauthorized = (message = "Authentication required") => new CrmError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "Forbidden") => new CrmError(403, "FORBIDDEN", message);
export const notFound = (message = "Not found") => new CrmError(404, "NOT_FOUND", message);
export const conflict = (code: string, message: string, details?: Record<string, unknown>) =>
  new CrmError(409, code, message, details);
