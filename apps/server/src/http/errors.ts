import type { ErrorCode } from "@pm/api";
import type { FastifyError, FastifyInstance, FastifyReply } from "fastify";

export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const errors = {
  validation: (detail: string, extra?: Record<string, unknown>) =>
    new AppError(400, "validation_error", detail, extra),
  invalidInvite: () => new AppError(400, "invalid_invite", "Invite is invalid or expired"),
  invalidCredentials: () => new AppError(401, "invalid_credentials", "Invalid email or password"),
  invalidTwoFactor: () => new AppError(401, "invalid_two_factor", "Invalid second factor"),
  unauthorized: () => new AppError(401, "session_expired", "Session is missing or expired"),
  reauthRequired: () => new AppError(403, "reauth_required", "Recent re-authentication required"),
  forbidden: () => new AppError(403, "forbidden", "Forbidden"),
  accountDisabled: () => new AppError(403, "account_disabled", "Account is disabled"),
  twoFactorSetupRequired: () =>
    new AppError(403, "two_factor_setup_required", "Set up two-factor authentication first"),
  notFound: () => new AppError(404, "not_found", "Not found"),
  conflict: (detail: string, extra?: Record<string, unknown>) =>
    new AppError(409, "conflict", detail, extra),
  rateLimited: () => new AppError(429, "rate_limited", "Too many requests"),
};

/**
 * Query errors carry bound parameters (ciphertexts, hashes) in `message` and `params`, so only
 * names, codes and the underlying cause are logged for errors that wrap one.
 */
export function toLoggableError(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) return { name: typeof error };
  const cause = (error as { cause?: unknown }).cause;
  if (cause === undefined || cause === null) {
    return {
      name: error.name,
      code: (error as { code?: unknown }).code,
      message: error.message,
      stack: error.stack,
    };
  }
  const c = cause as { name?: unknown; message?: unknown; code?: unknown; stack?: unknown };
  return {
    name: error.name,
    cause: { name: c.name, message: c.message, code: c.code, stack: c.stack },
  };
}

function sendProblem(
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  title: string,
  extra?: Record<string, unknown>,
): FastifyReply {
  return reply
    .status(status)
    .type("application/problem+json")
    .send({ type: "about:blank", title, status, code, ...extra });
}

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AppError) {
      return sendProblem(reply, error.status, error.code, error.message, error.extra);
    }
    const status = error.statusCode ?? 500;
    if (status === 429) return sendProblem(reply, 429, "rate_limited", "Too many requests");
    if (status >= 400 && status < 500) {
      // Malformed JSON, body too large, unsupported media type, ...
      return sendProblem(reply, status, "validation_error", error.message);
    }
    request.log.error({ err: toLoggableError(error) }, "unhandled error");
    return sendProblem(reply, 500, "internal_error", "Internal server error");
  });
  app.setNotFoundHandler((_request, reply) => sendProblem(reply, 404, "not_found", "Not found"));
}
