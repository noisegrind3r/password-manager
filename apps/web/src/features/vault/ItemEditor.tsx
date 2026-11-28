import { ConflictError, type VaultItem } from "@pm/client";
import {
  Banner,
  Button,
  Checkbox,
  PasswordField,
  SelectField,
  TextareaField,
  TextField,
} from "@pm/ui";
import { type ItemPayload, parseTotpSecret } from "@pm/vault";
import { type FormEvent, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { GeneratorPopover } from "./GeneratorPopover";

type Match = "domain" | "host" | "exact" | "never";
type UrlEntry = { key: number; uri: string; match: Match };

export type EditorTarget =
  | { kind: "create"; type: "login" | "note" }
  | { kind: "edit"; item: VaultItem & { status: "ok" } };

const MATCH_OPTIONS: { value: Match; label: string }[] = [
  { value: "domain", label: t("editor.matchDomain") },
  { value: "host", label: t("editor.matchHost") },
  { value: "exact", label: t("editor.matchExact") },
  { value: "never", label: t("editor.matchNever") },
];

export function ItemEditor({
  target,
  onSaved,
  onCancel,
  onConflict,
}: {
  target: EditorTarget;
  onSaved: (id: string) => void;
  onCancel: () => void;
  onConflict: (error: ConflictError) => void;
}) {
  const store = useVaultStore();
  const snapshot = useVault();
  const existing = target.kind === "edit" ? target.item : null;
  const type = target.kind === "edit" ? target.item.payload.type : target.type;
  const existingLogin = existing?.payload.type === "login" ? existing.payload.login : null;
  const defaultMatch: Match =
    snapshot.state === "unlocked" ? snapshot.settings.defaultUriMatch : "domain";

  // The revision the editor was opened at; later syncs must not move it.
  const [expectedRevision] = useState(existing?.revision);
  const nextKey = useRef(0);
  const newUrl = (uri = "", match: Match = defaultMatch): UrlEntry => ({
    key: nextKey.current++,
    uri,
    match,
  });

  const [name, setName] = useState(existing?.payload.name ?? "");
  const [username, setUsername] = useState(existingLogin?.username ?? "");
  const [password, setPassword] = useState(existingLogin?.password ?? "");
  const [urls, setUrls] = useState<UrlEntry[]>(() => {
    const saved = existingLogin?.uris ?? [];
    return saved.length > 0 ? saved.map((entry) => newUrl(entry.uri, entry.match)) : [newUrl()];
  });
  const [totp, setTotp] = useState(existingLogin?.totp ?? "");
  const [notes, setNotes] = useState(existing?.payload.notes ?? "");
  const [folderId, setFolderId] = useState(existing?.folderId ?? "");
  const [favorite, setFavorite] = useState(existing?.payload.favorite ?? false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const online = snapshot.state === "unlocked" && snapshot.online;
  const folders =
    snapshot.state === "unlocked"
      ? snapshot.folders.filter((folder) => folder.deletedAt === null)
      : [];

  const buildPayload = (): ItemPayload => {
    const common = {
      schemaVersion: 1 as const,
      name: name.trim(),
      favorite,
      ...(notes === "" ? {} : { notes }),
    };
    if (type === "note") return { ...common, type: "note" };
    return {
      ...common,
      type: "login",
      login: {
        ...(username === "" ? {} : { username }),
        ...(password === "" ? {} : { password }),
        ...(totp.trim() === "" ? {} : { totp: totp.trim() }),
        uris: urls
          .map(({ uri, match }) => ({ uri: uri.trim(), match }))
          .filter((entry) => entry.uri !== ""),
      },
      passwordHistory: existing?.payload.type === "login" ? existing.payload.passwordHistory : [],
    };
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const invalidName = name.trim() === "";
    let invalidTotp = false;
    if (type === "login" && totp.trim() !== "") {
      try {
        parseTotpSecret(totp);
      } catch {
        invalidTotp = true;
      }
    }
    setNameError(invalidName ? t("editor.nameRequired") : null);
    setTotpError(invalidTotp ? t("totp.invalid") : null);
    if (invalidName || invalidTotp) return;
    setBusy(true);
    setSaveError(null);
    try {
      const folder = folderId === "" ? null : folderId;
      const saved = existing
        ? await store.updateItem(existing.id, buildPayload(), folder, expectedRevision)
        : await store.createItem(buildPayload(), folder);
      onSaved(saved.id);
    } catch (error) {
      if (error instanceof ConflictError) onConflict(error);
      else setSaveError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const updateUrl = (key: number, patch: Partial<UrlEntry>) =>
    setUrls((current) =>
      current.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      <h2 className="font-semibold text-xl">
        {existing ? t("editor.titleEdit") : t("editor.titleNew")}
      </h2>
      <TextField
        label={t("editor.name")}
        value={name}
        error={nameError}
        onChange={(event) => setName(event.target.value)}
      />
      {type === "login" ? (
        <>
          <TextField
            label={t("editor.username")}
            value={username}
            autoComplete="off"
            onChange={(event) => setUsername(event.target.value)}
          />
          <PasswordField
            label={t("editor.password")}
            showLabel={t("common.show")}
            hideLabel={t("common.hide")}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <div>
            <GeneratorPopover onUse={setPassword} />
          </div>
          <div className="flex flex-col gap-3">
            {urls.map((entry, index) => (
              <div key={entry.key} className="flex items-end gap-2">
                <TextField
                  label={t("editor.url")}
                  value={entry.uri}
                  className="min-w-0 flex-1"
                  onChange={(event) => updateUrl(entry.key, { uri: event.target.value })}
                />
                <SelectField
                  label={t("editor.match")}
                  value={entry.match}
                  options={MATCH_OPTIONS}
                  onChange={(event) => updateUrl(entry.key, { match: event.target.value as Match })}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setUrls((current) => current.filter((e) => e.key !== entry.key))}
                >
                  {t("editor.removeUrl", { n: index + 1 })}
                </Button>
              </div>
            ))}
            <div>
              <Button size="sm" onClick={() => setUrls((current) => [...current, newUrl()])}>
                {t("editor.addUrl")}
              </Button>
            </div>
          </div>
          <TextField
            label={t("editor.totp")}
            value={totp}
            error={totpError}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTotp(event.target.value)}
          />
        </>
      ) : null}
      <TextareaField
        label={t("editor.notes")}
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />
      <SelectField
        label={t("editor.folder")}
        value={folderId}
        options={[
          { value: "", label: t("editor.noFolder") },
          ...folders.map((folder) => ({
            value: folder.id,
            label: folder.name ?? t("editor.unnamedFolder"),
          })),
        ]}
        onChange={(event) => setFolderId(event.target.value)}
      />
      <Checkbox label={t("editor.favorite")} checked={favorite} onCheckedChange={setFavorite} />
      {saveError ? <Banner tone="error">{saveError}</Banner> : null}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!online}>
          {t("common.save")}
        </Button>
        <Button onClick={onCancel}>{t("common.cancel")}</Button>
      </div>
    </form>
  );
}
