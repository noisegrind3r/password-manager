import { Button, Spinner } from "@pm/ui";
import { parseItemUri } from "@pm/vault";
import { useEffect, useState } from "react";
import type { ItemDetail as ItemDetailData } from "../background/controller";
import { t } from "../i18n/t";
import type { ErrorCode } from "../shared/messages";
import { errorMessage } from "./errors";
import type { Notify, Rpc } from "./rpc";

const MASK = "••••••••";

type Totp = { code: string; secondsRemaining: number };

/** A TOTP code that asks the worker for a fresh one whenever the seconds run out. */
function useTotp(
  id: string,
  enabled: boolean,
  rpc: Rpc,
): { totp: Totp | null; failed: ErrorCode | null } {
  const [totp, setTotp] = useState<Totp | null>(null);
  const [failed, setFailed] = useState<ErrorCode | null>(null);
  const [round, setRound] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` re-fetches; rpc is stable per render of the parent
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // one retry after 2 s, then the error is shown instead of an endless spinner
    const load = (canRetry: boolean) => {
      void rpc<{ ok: true; code: string; secondsRemaining: number }>({ type: "totpCode", id }).then(
        (reply) => {
          if (cancelled) return;
          if (reply.ok) {
            setTotp(reply);
            setFailed(null);
          } else if (canRetry) retry = setTimeout(() => load(false), 2000);
          else {
            setTotp(null);
            setFailed(reply.error);
          }
        },
      );
    };
    load(true);
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [id, enabled, round]);

  useEffect(() => {
    if (!totp) return;
    const timer = setTimeout(() => {
      if (totp.secondsRemaining <= 1) setRound((n) => n + 1);
      else setTotp({ ...totp, secondsRemaining: totp.secondsRemaining - 1 });
    }, 1000);
    return () => clearTimeout(timer);
  }, [totp]);

  return { totp, failed };
}

export function ItemDetail({
  id,
  serverUrl,
  rpc,
  notify,
  onBack,
}: {
  id: string;
  serverUrl: string;
  rpc: Rpc;
  notify: Notify;
  onBack: () => void;
}) {
  const [item, setItem] = useState<ItemDetailData | null>(null);
  // plaintext lives only here and is dropped on hide or when this view unmounts
  const [revealed, setRevealed] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once per item
  useEffect(() => {
    let cancelled = false;
    void rpc<{ ok: true; item: ItemDetailData }>({ type: "getItem", id }).then((reply) => {
      if (cancelled) return;
      if (reply.ok) setItem(reply.item);
      else {
        notify(errorMessage(reply.error));
        onBack();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const { totp, failed: totpFailed } = useTotp(id, item?.hasTotp === true, rpc);

  async function copy(field: "username" | "password" | "totp") {
    const reply = await rpc<{ ok: true }>({ type: "copyField", id, field });
    notify(reply.ok ? t("vault.copied") : errorMessage(reply.error));
  }

  async function toggleReveal() {
    if (revealed !== null) {
      setRevealed(null);
      return;
    }
    const reply = await rpc<{ ok: true; password: string }>({ type: "reveal", id });
    if (reply.ok) setRevealed(reply.password);
    else notify(errorMessage(reply.error));
  }

  if (!item) {
    return (
      <div className="flex flex-col gap-3 p-4">
        <Button size="sm" onClick={onBack} className="self-start">
          {t("item.back")}
        </Button>
        <Spinner />
      </div>
    );
  }

  return (
    <article className="flex flex-col gap-3 p-4">
      <Button size="sm" onClick={onBack} className="self-start">
        {t("item.back")}
      </Button>
      <h2 className="break-words font-semibold text-lg">{item.name}</h2>

      {item.username ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-muted text-xs">{t("item.username")}</div>
            <div className="truncate text-sm">{item.username}</div>
          </div>
          <Button size="sm" onClick={() => void copy("username")}>
            {t("item.copy")}
          </Button>
        </div>
      ) : null}

      {item.hasPassword ? (
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-muted text-xs">{t("item.password")}</div>
            <div className="break-all font-mono text-sm">{revealed ?? MASK}</div>
          </div>
          <div className="flex gap-1">
            <Button size="sm" onClick={() => void toggleReveal()}>
              {revealed === null ? t("item.show") : t("item.hide")}
            </Button>
            <Button size="sm" onClick={() => void copy("password")}>
              {t("item.copy")}
            </Button>
          </div>
        </div>
      ) : null}

      {item.hasTotp ? (
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-muted text-xs">{t("item.totp")}</div>
            {totp ? (
              <div className="font-mono text-sm">
                {totp.code} <span className="text-muted">({totp.secondsRemaining})</span>
              </div>
            ) : totpFailed ? (
              <div className="text-danger text-sm">{errorMessage(totpFailed)}</div>
            ) : (
              <Spinner className="size-4" />
            )}
          </div>
          <Button size="sm" onClick={() => void copy("totp")}>
            {t("item.copy")}
          </Button>
        </div>
      ) : null}

      {item.uris.length > 0 ? (
        <div>
          <div className="text-muted text-xs">{t("item.uris")}</div>
          {/* biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver */}
          <ul role="list" className="flex flex-col gap-0.5 text-sm">
            {item.uris.map((uri) => {
              const url = parseItemUri(uri);
              return (
                <li key={uri} className="break-all">
                  {url ? (
                    <a
                      href={url.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline"
                    >
                      {uri}
                    </a>
                  ) : (
                    uri
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {item.notes ? (
        <div>
          <div className="text-muted text-xs">{t("item.notes")}</div>
          <pre className="whitespace-pre-wrap font-sans text-sm">{item.notes}</pre>
        </div>
      ) : null}

      <Button
        size="sm"
        onClick={() => void chrome.tabs.create({ url: `${serverUrl}/vault?item=${item.id}` })}
      >
        {t("item.openWeb")}
      </Button>
    </article>
  );
}
