import type { MessageKey } from "../i18n/t";
import { t } from "../i18n/t";
import type { ErrorCode } from "../shared/messages";

export function errorMessage(code: ErrorCode): string {
  return t(`error.${code}` satisfies MessageKey);
}
