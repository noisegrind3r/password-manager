import type { VaultItem } from "@pm/client";
import { Button, IconButton } from "@pm/ui";
import { Eye, EyeOff } from "lucide-react";
import { type ReactNode, useState } from "react";
import { t } from "../../i18n/t";
import { CopyButton } from "./CopyButton";
import { PasswordHistory } from "./PasswordHistory";
import { TotpCode } from "./TotpCode";

const MASK = "••••••••";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="flex items-center gap-2 break-all text-sm">{children}</dd>
    </div>
  );
}

/** Only web links open as anchors; anything else (javascript:, data:) stays plain text. */
function isWebUrl(uri: string): boolean {
  try {
    const { protocol } = new URL(uri);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

const formatDate = (iso: string) => new Date(iso).toLocaleString("ru");

export function ItemView({
  item,
  readOnly,
  onEdit,
  onTrash,
}: {
  item: VaultItem;
  readOnly: boolean;
  onEdit: () => void;
  onTrash: () => void;
}) {
  const [revealed, setRevealed] = useState(false);
  if (item.status !== "ok") {
    return <p className="text-muted">{t("vault.corrupt")}</p>;
  }
  const { payload } = item;
  const login = payload.type === "login" ? payload.login : null;
  return (
    <article className="flex flex-col gap-4">
      <h2 className="font-semibold text-xl">{payload.name}</h2>
      <dl className="flex flex-col gap-3">
        {login?.username ? (
          <Row label={t("item.username")}>
            <span>{login.username}</span>
            <CopyButton label={t("item.copyUsername")} text={login.username} />
          </Row>
        ) : null}
        {login?.password ? (
          <Row label={t("item.password")}>
            <span className="font-mono">{revealed ? login.password : MASK}</span>
            <IconButton
              label={revealed ? t("item.hidePassword") : t("item.showPassword")}
              size="sm"
              variant="ghost"
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </IconButton>
            <CopyButton label={t("item.copyPassword")} text={login.password} />
          </Row>
        ) : null}
        {login?.totp ? (
          <Row label={t("editor.totp")}>
            <TotpCode secret={login.totp} />
          </Row>
        ) : null}
        {login && login.uris.length > 0 ? (
          <Row label={t("item.urls")}>
            <ul className="flex flex-col gap-1">
              {login.uris.map((entry, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static list without ids
                <li key={index}>
                  {isWebUrl(entry.uri) ? (
                    <a
                      href={entry.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline"
                    >
                      {entry.uri}
                    </a>
                  ) : (
                    entry.uri
                  )}
                </li>
              ))}
            </ul>
          </Row>
        ) : null}
        {payload.notes ? (
          <Row label={t("item.notes")}>
            <span className="whitespace-pre-wrap">{payload.notes}</span>
          </Row>
        ) : null}
        <Row label={t("item.created")}>{formatDate(item.createdAt)}</Row>
        <Row label={t("item.updated")}>{formatDate(item.updatedAt)}</Row>
      </dl>
      {payload.type === "login" && payload.passwordHistory.length > 0 ? (
        <PasswordHistory entries={payload.passwordHistory} />
      ) : null}
      {readOnly ? null : (
        <div className="flex gap-2">
          <Button onClick={onEdit}>{t("item.edit")}</Button>
          <Button variant="danger" onClick={onTrash}>
            {t("item.trash")}
          </Button>
        </div>
      )}
    </article>
  );
}
