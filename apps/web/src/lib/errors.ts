import {
  ApiError,
  NetworkError,
  UnlockInProgressError,
  VaultLockedError,
  WrongPasswordError,
} from "@pm/client";
import { type MessageKey, t } from "../i18n/t";

const BY_CODE: Partial<Record<ApiError["code"], MessageKey>> = {
  invalid_credentials: "error.invalidCredentials",
  invalid_two_factor: "error.invalidTwoFactor",
  account_disabled: "error.accountDisabled",
  invalid_invite: "error.invalidInvite",
  conflict: "error.conflict",
  validation_error: "error.validation",
  session_expired: "error.sessionExpired",
  two_factor_setup_required: "error.twoFactorSetupRequired",
  forbidden: "error.forbidden",
  not_found: "error.notFound",
};

/** The only way errors reach the user: a message, never the error object or its payload. */
export function errorMessage(error: unknown): string {
  if (error instanceof WrongPasswordError) return t("error.wrongPassword");
  if (error instanceof NetworkError) return t("error.network");
  if (error instanceof VaultLockedError) return t("error.locked");
  if (error instanceof UnlockInProgressError) return t("error.unlockInProgress");
  if (error instanceof ApiError) {
    if (error.code === "rate_limited") {
      const seconds = error.extra.retryAfter;
      return typeof seconds === "number" && seconds > 0
        ? t("error.rateLimited", { seconds })
        : t("error.rateLimitedLater");
    }
    const key = BY_CODE[error.code];
    return key ? t(key) : t("error.server");
  }
  return t("error.unknown");
}
