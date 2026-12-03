import { Button, Checkbox, ConfirmDialog, PasswordField, SelectField, useToast } from "@pm/ui";
import { openPmExport, sealPmExport, toLastPassCsv, toPlainJson } from "@pm/vault";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { StrengthMeter, useStrength } from "../auth/StrengthMeter";
import { ReauthCancelledError, useReauth } from "../settings/reauth";
import { downloadText, exportFileName } from "./download";
import { MAX_IMPORT_FILE_BYTES } from "./import-limits";
import { unexportableCount } from "./unexportable";

const MIN_LENGTH = 12;

type PlainFormat = "csv" | "json";

export function ExportCard() {
  const snapshot = useVault();
  const store = useVaultStore();
  const reauth = useReauth();
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [format, setFormat] = useState<PlainFormat>("csv");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [plainError, setPlainError] = useState<string | null>(null);
  const [tooLarge, setTooLarge] = useState(false);
  const [acceptLoss, setAcceptLoss] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const strength = useStrength(password, [snapshot.state === "unlocked" ? snapshot.email : ""]);

  if (snapshot.state !== "unlocked") return null;
  const online = snapshot.online;
  const corrupt = unexportableCount(snapshot.items);
  const blocked = corrupt > 0 && !acceptLoss;
  const mismatch = repeat !== "" && repeat !== password;
  const canSubmit =
    online &&
    !blocked &&
    password.length >= MIN_LENGTH &&
    strength.score !== null &&
    strength.score >= 3 &&
    password === repeat;

  async function onEncrypted(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setTooLarge(false);
    try {
      await reauth(() => store.api.exportAuth());
      if (!mounted.current) return;
      const data = store.exportSnapshot();
      // Argon2 blocks the main thread for about a second: let the spinner render first.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (!mounted.current) return;
      const text = sealPmExport(data, password);
      let verified = false;
      try {
        const opened = openPmExport(text, password);
        verified =
          opened.items.length === data.items.length &&
          opened.folders.length === data.folders.length;
      } catch {
        verified = false;
      }
      if (!mounted.current) return;
      if (!verified) {
        setError(t("transfer.export.verifyFailed"));
        return;
      }
      setTooLarge(new Blob([text]).size > MAX_IMPORT_FILE_BYTES);
      downloadText(text, exportFileName("encrypted", new Date()), "application/json");
      toast(t("transfer.export.done"), "success");
    } catch (caught) {
      if (mounted.current && !(caught instanceof ReauthCancelledError)) {
        setError(errorMessage(caught));
      }
    } finally {
      if (mounted.current) {
        setPassword("");
        setRepeat("");
        setBusy(false);
      }
    }
  }

  async function onPlain() {
    setPlainError(null);
    try {
      await reauth(() => store.api.exportAuth());
      if (!mounted.current) return;
      const data = store.exportSnapshot();
      const now = new Date();
      if (format === "csv") {
        downloadText(toLastPassCsv(data), exportFileName("csv", now), "text/csv");
      } else {
        downloadText(
          toPlainJson(data, now.toISOString()),
          exportFileName("json", now),
          "application/json",
        );
      }
      toast(t("transfer.export.done"), "success");
    } catch (caught) {
      if (mounted.current && !(caught instanceof ReauthCancelledError)) {
        setPlainError(errorMessage(caught));
      }
      throw caught; // keeps the dialog open
    }
  }

  return (
    <div className="flex max-w-xl flex-col gap-6">
      {corrupt > 0 ? (
        <div role="alert" className="flex flex-col gap-2 text-sm">
          <p>{t("transfer.export.corrupt", { count: corrupt })}</p>
          <Checkbox
            label={t("transfer.export.corruptAccept")}
            checked={acceptLoss}
            onCheckedChange={setAcceptLoss}
          />
        </div>
      ) : null}
      <section aria-labelledby="export-encrypted" className="flex flex-col gap-3">
        <h3 id="export-encrypted" className="font-medium">
          {t("transfer.export.encrypted")}
        </h3>
        <p className="text-muted text-sm">{t("transfer.export.encrypted.text")}</p>
        <form onSubmit={(event) => void onEncrypted(event)} className="flex flex-col gap-3">
          <PasswordField
            label={t("transfer.export.password")}
            showLabel={t("common.show")}
            hideLabel={t("common.hide")}
            autoComplete="new-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
          />
          <StrengthMeter score={strength.shown} hasPassword={password !== ""} />
          <PasswordField
            label={t("transfer.export.repeat")}
            showLabel={t("common.show")}
            hideLabel={t("common.hide")}
            autoComplete="new-password"
            required
            value={repeat}
            error={mismatch ? t("transfer.export.mismatch") : null}
            onChange={(event) => setRepeat(event.target.value)}
            disabled={busy}
          />
          {online ? null : (
            <p role="status" className="text-muted text-sm">
              {t("transfer.offline")}
            </p>
          )}
          {error !== null ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
          {tooLarge ? (
            <p role="status" className="text-sm">
              {t("transfer.export.tooLarge")}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="primary" loading={busy} disabled={!canSubmit}>
              {t("transfer.export.download")}
            </Button>
          </div>
        </form>
      </section>
      <section aria-labelledby="export-plain" className="flex flex-col gap-3">
        <h3 id="export-plain" className="font-medium">
          {t("transfer.export.plain")}
        </h3>
        <SelectField
          label={t("transfer.export.plain.format")}
          value={format}
          onChange={(event) => setFormat(event.target.value as PlainFormat)}
          options={[
            { value: "csv", label: t("transfer.export.plain.csv") },
            { value: "json", label: t("transfer.export.plain.json") },
          ]}
        />
        <div>
          <Button disabled={!online || blocked} onClick={() => setConfirmOpen(true)}>
            {t("transfer.export.download")}
          </Button>
        </div>
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={(next) => {
            setConfirmOpen(next);
            if (!next) setPlainError(null);
          }}
          title={t("transfer.export.plain.confirmTitle")}
          description={plainError ?? t("transfer.export.plain.confirmText")}
          confirmLabel={t("transfer.export.plain.confirm")}
          cancelLabel={t("common.cancel")}
          danger
          onConfirm={onPlain}
        />
      </section>
    </div>
  );
}
