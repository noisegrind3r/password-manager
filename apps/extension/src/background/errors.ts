import {
  ApiError,
  ConflictError,
  NetworkError,
  NotLockedError,
  VaultLockedError,
  WrongPasswordError,
} from "@pm/client";
import type { ErrorCode } from "../shared/messages";

const API_CODES: Partial<Record<ApiError["code"], ErrorCode>> = {
  invalid_credentials: "wrong_password",
  invalid_two_factor: "invalid_two_factor",
  two_factor_setup_required: "two_factor_setup_required",
  account_disabled: "account_disabled",
  rate_limited: "rate_limited",
  session_expired: "session_expired",
};

/** Maps by type and API code only; `error.message` is never read (it may carry user data). */
export function toErrorCode(error: unknown): ErrorCode {
  if (error instanceof WrongPasswordError) return "wrong_password";
  if (error instanceof NetworkError) return "network";
  if (error instanceof ConflictError) return "conflict";
  if (error instanceof VaultLockedError || error instanceof NotLockedError) return "locked";
  if (error instanceof ApiError) return API_CODES[error.code] ?? "unknown";
  return "unknown";
}
