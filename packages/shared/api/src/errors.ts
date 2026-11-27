export const ERROR_CODES = [
  "validation_error",
  "invalid_invite",
  "invalid_credentials",
  "invalid_two_factor",
  "session_expired",
  "reauth_required",
  "forbidden",
  "account_disabled",
  "two_factor_setup_required",
  "not_found",
  "conflict",
  "rate_limited",
  "internal_error",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** RFC 9457 problem details with a machine-readable `code`. */
export type ProblemDetails = {
  type: string;
  title: string;
  status: number;
  code: ErrorCode;
  [extra: string]: unknown;
};
