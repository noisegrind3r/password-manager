import { isApiError } from "@pm/client";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";

/** A 409 from the admin endpoints means the action would leave the system without an admin. */
export function adminErrorMessage(error: unknown): string {
  return isApiError(error, "conflict") ? t("admin.lastAdmin") : errorMessage(error);
}
