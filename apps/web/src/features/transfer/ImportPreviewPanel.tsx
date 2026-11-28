import { MAX_BATCH_ITEMS } from "@pm/api";
import { Button } from "@pm/ui";
import { t } from "../../i18n/t";
import { REASON_MESSAGES } from "./import-messages";
import { type ImportPreview, selectEntries } from "./import-preview";

const MAX_SHOWN_ERRORS = 100;

export function ImportPreviewPanel({
  preview,
  skipDuplicates,
  online,
  onSkipChange,
  onSubmit,
}: {
  preview: ImportPreview;
  skipDuplicates: boolean;
  online: boolean;
  onSkipChange: (skip: boolean) => void;
  onSubmit: () => void;
}) {
  const count = selectEntries(preview, skipDuplicates).length;
  const blocked = !online
    ? t("transfer.offline")
    : count === 0
      ? t("transfer.import.nothing")
      : count > MAX_BATCH_ITEMS
        ? t("transfer.import.tooMany")
        : null;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        {t("transfer.import.summary", {
          logins: preview.logins,
          notes: preview.notes,
          folders: preview.folderNames.length,
          newFolders: preview.newFolderNames.length,
        })}
      </p>
      {preview.errors.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="font-medium text-sm">{t("transfer.import.errors")}</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver */}
          <ul role="list" aria-label={t("transfer.import.errors")} className="text-danger text-sm">
            {preview.errors.slice(0, MAX_SHOWN_ERRORS).map((error) => (
              <li key={error.line}>
                {t("transfer.import.errorLine", {
                  line: error.line,
                  reason: t(REASON_MESSAGES[error.reason]),
                })}
              </li>
            ))}
          </ul>
          {preview.errors.length > MAX_SHOWN_ERRORS ? (
            <p className="text-danger text-sm">
              {t("transfer.import.moreErrors", { count: preview.errors.length - MAX_SHOWN_ERRORS })}
            </p>
          ) : null}
        </div>
      ) : null}
      {preview.duplicates.size > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium text-sm">
            {t("transfer.import.duplicates", { count: preview.duplicates.size })}
          </legend>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="import-duplicates"
              checked={skipDuplicates}
              onChange={() => onSkipChange(true)}
            />
            {t("transfer.import.skipDuplicates")}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="import-duplicates"
              checked={!skipDuplicates}
              onChange={() => onSkipChange(false)}
            />
            {t("transfer.import.importAll")}
          </label>
        </fieldset>
      ) : null}
      {blocked !== null ? (
        <p role="status" className="text-muted text-sm">
          {blocked}
        </p>
      ) : null}
      <div>
        <Button variant="primary" disabled={blocked !== null} onClick={onSubmit}>
          {t("transfer.import.submit")}
        </Button>
      </div>
    </div>
  );
}
