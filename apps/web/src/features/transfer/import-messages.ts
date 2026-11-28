import type { ImportErrorReason } from "@pm/vault";
import type { MessageKey } from "../../i18n/t";

export const REASON_MESSAGES: Record<ImportErrorReason, MessageKey> = {
  name_too_long: "transfer.reason.name_too_long",
  notes_too_long: "transfer.reason.notes_too_long",
  field_too_long: "transfer.reason.field_too_long",
  invalid: "transfer.reason.invalid",
};
