import { type ImportPlan, planImport } from "@pm/client";
import { Banner, Button, CONTROL_CLASS, PasswordField, SelectField, Spinner } from "@pm/ui";
import {
  ExportPasswordError,
  ImportFormatError,
  openPmExport,
  parseLastPassCsv,
  snapshotToEntries,
} from "@pm/vault";
import { type ChangeEvent, type FormEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { ReauthCancelledError, useReauth } from "../settings/reauth";
import { ImportPreviewPanel } from "./ImportPreviewPanel";
import { MAX_IMPORT_FILE_BYTES } from "./import-limits";
import { buildPreview, type ImportPreview, selectEntries } from "./import-preview";

type Source = "lastpass" | "pmExport";
type Step = "choose" | "password" | "preview" | "importing" | "failed" | "done";

export function ImportCard() {
  const snapshot = useVault();
  const store = useVaultStore();
  const reauth = useReauth();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("choose");
  const [source, setSource] = useState<Source>("lastpass");
  const [text, setText] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [doneCount, setDoneCount] = useState(0);
  const [doneSource, setDoneSource] = useState<Source>("lastpass");
  const reads = useRef(0);

  if (snapshot.state !== "unlocked") return null;
  const defaultUriMatch = snapshot.settings.defaultUriMatch;
  const liveFolders = snapshot.folders.flatMap((folder) =>
    folder.deletedAt === null && folder.name !== null ? [{ id: folder.id, name: folder.name }] : [],
  );
  const vault = () => ({
    payloads: snapshot.items.flatMap((item) =>
      item.status === "ok" && item.deletedAt === null ? [item.payload] : [],
    ),
    folderNames: liveFolders.map((folder) => folder.name),
  });

  function discard() {
    reads.current += 1;
    setText(null);
    setPassword("");
    setPreview(null);
    setPlan(null);
    setSkipDuplicates(true);
    setError(null);
    setBusy(false);
  }

  function reset() {
    discard();
    setStep("choose");
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const file = input.files?.[0];
    input.value = "";
    reset();
    if (!file) return;
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setError(t("transfer.import.unrecognized"));
      return;
    }
    const ticket = reads.current;
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    } catch (caught) {
      if (ticket === reads.current) {
        setError(caught instanceof TypeError ? t("transfer.import.notUtf8") : errorMessage(caught));
      }
      return;
    }
    if (ticket !== reads.current) return;
    if (source === "pmExport") {
      setText(content);
      setStep("password");
      return;
    }
    try {
      const parsed = parseLastPassCsv(content, {
        defaultUriMatch,
        untitledName: t("transfer.untitled"),
      });
      setPreview(buildPreview(parsed, vault()));
      setStep("preview");
    } catch (caught) {
      setError(
        caught instanceof ImportFormatError
          ? t("transfer.import.unrecognized")
          : errorMessage(caught),
      );
    }
  }

  async function onOpen(event: FormEvent) {
    event.preventDefault();
    if (text === null) return;
    const attempt = password;
    const ticket = reads.current;
    setBusy(true);
    setError(null);
    // Argon2 blocks the main thread for about a second: let the spinner render first.
    await new Promise((resolve) => setTimeout(resolve, 0));
    try {
      const entries = snapshotToEntries(openPmExport(text, attempt));
      if (ticket !== reads.current) return;
      setPreview(buildPreview({ entries, errors: [] }, vault()));
      setStep("preview");
    } catch (caught) {
      if (ticket !== reads.current) return;
      setError(
        caught instanceof ExportPasswordError
          ? t("transfer.import.wrongPassword")
          : caught instanceof ImportFormatError
            ? t("transfer.import.unrecognized")
            : errorMessage(caught),
      );
    } finally {
      setPassword("");
      setBusy(false);
    }
  }

  async function run(target: ImportPlan, cancelledStep: Step) {
    const previousError = error;
    setStep("importing");
    setError(null);
    try {
      const created = await reauth(() => store.importEntries(target));
      setDoneCount(created.length);
      setDoneSource(source);
      setPreview(null);
      setPlan(null);
      setText(null);
      setStep("done");
    } catch (caught) {
      if (caught instanceof ReauthCancelledError) {
        setError(previousError);
        setStep(cancelledStep);
        return;
      }
      setError(errorMessage(caught));
      setStep("failed");
    }
  }

  function onImport() {
    if (preview === null) return;
    const next = planImport(selectEntries(preview, skipDuplicates), liveFolders, Date.now());
    setPlan(next);
    void run(next, "preview");
  }

  const choosing = step === "choose" || step === "password" || step === "preview";
  return (
    <div className="flex max-w-xl flex-col gap-4">
      {choosing ? (
        <>
          <SelectField
            label={t("transfer.import.source")}
            value={source}
            onChange={(event) => {
              setSource(event.target.value as Source);
              reset();
            }}
            options={[
              { value: "lastpass", label: t("transfer.import.source.lastpass") },
              { value: "pmExport", label: t("transfer.import.source.pmExport") },
            ]}
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="import-file" className="font-medium text-sm">
              {t("transfer.import.file")}
            </label>
            <input
              id="import-file"
              type="file"
              accept={source === "lastpass" ? ".csv,text/csv" : ".json,application/json"}
              onChange={(event) => void onFile(event)}
              className={`${CONTROL_CLASS} py-2`}
            />
          </div>
        </>
      ) : null}
      {step === "choose" && error !== null ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      {step === "password" ? (
        <form onSubmit={(event) => void onOpen(event)} className="flex flex-col gap-3">
          <PasswordField
            label={t("transfer.import.exportPassword")}
            showLabel={t("common.show")}
            hideLabel={t("common.hide")}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
          />
          {error !== null ? (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="primary" loading={busy}>
              {t("transfer.import.open")}
            </Button>
          </div>
        </form>
      ) : null}
      {step === "preview" && preview !== null ? (
        <ImportPreviewPanel
          preview={preview}
          skipDuplicates={skipDuplicates}
          online={snapshot.online}
          onSkipChange={setSkipDuplicates}
          onSubmit={onImport}
        />
      ) : null}
      {step === "importing" ? (
        <p role="status" className="flex items-center gap-2 text-muted text-sm">
          <Spinner />
          {t("transfer.import.importing")}
        </p>
      ) : null}
      {step === "failed" ? (
        <div className="flex flex-col gap-3">
          <Banner tone="error">
            <p>{t("transfer.import.failed")}</p>
            <p role="alert">{error}</p>
          </Banner>
          {snapshot.online ? null : (
            <p role="status" className="text-muted text-sm">
              {t("transfer.offline")}
            </p>
          )}
          <div>
            <Button
              variant="primary"
              disabled={!snapshot.online}
              onClick={() => {
                if (plan !== null) void run(plan, "failed");
              }}
            >
              {t("transfer.import.retry")}
            </Button>
          </div>
        </div>
      ) : null}
      {step === "done" ? (
        <div className="flex flex-col gap-3">
          <p role="status" className="text-sm">
            {t("transfer.import.done", { count: doneCount })}
          </p>
          {doneSource === "lastpass" ? (
            <p role="status" className="text-sm">
              {t("transfer.import.deleteCsv")}
            </p>
          ) : null}
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => navigate("/vault")}>
              {t("transfer.import.openVault")}
            </Button>
            <Button onClick={reset}>{t("transfer.import.again")}</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
