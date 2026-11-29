import { Button } from "@pm/ui";
import { useCallback, useEffect, useState } from "react";
import type { InlineContext } from "../background/controller";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import { send } from "../shared/send";

const AUTO_DISMISS_MS = 30_000;

export function SaveBanner({
  nonce,
  context,
  guard,
}: {
  nonce: string;
  context: Extract<InlineContext, { kind: "save" }>;
  guard: () => boolean;
}) {
  const { save } = context;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const decide = useCallback(
    (decision: "confirm" | "dismiss") =>
      send<{ ok: true }>({ type: "inlineSave", nonce, decision }),
    [nonce],
  );

  useEffect(() => {
    if (save === null) void send({ type: "inlineClose", nonce });
  }, [save, nonce]);

  // every banner, the "not saved" one included, goes after 30 s; never while a save is written
  useEffect(() => {
    if (save === null || busy) return;
    const timer = setTimeout(() => void decide("dismiss"), AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [save, decide, busy]);

  if (save === null) return null;

  if ("blocked" in save) {
    return (
      <div className="flex flex-col gap-2 p-3">
        <p className="text-sm">
          {save.blocked === "locked" ? t("inline.notSavedLocked") : t("inline.notSavedOffline")}
        </p>
        <Button size="sm" onClick={() => void decide("dismiss")}>
          {t("inline.ok")}
        </Button>
      </div>
    );
  }

  const updating = save.plan === "update";
  const title = updating
    ? t("inline.saveUpdate", { name: save.name ?? save.host })
    : t("inline.saveNew", { host: save.host });

  async function confirm() {
    if (!guard()) return;
    setBusy(true);
    const reply = await decide("confirm");
    setBusy(false);
    setError(reply.ok ? null : errorMessage(reply.error));
  }

  return (
    <div className="flex flex-col gap-2 p-3">
      <p className="font-medium text-sm">{title}</p>
      <p className="text-muted text-xs">{save.username ?? t("inline.noUsername")}</p>
      <p className="font-mono text-sm">••••••••</p>
      {error ? <p className="text-danger text-xs">{error}</p> : null}
      <div className="flex gap-2">
        <Button size="sm" variant="primary" loading={busy} onClick={() => void confirm()}>
          {error ? t("inline.retry") : updating ? t("inline.update") : t("inline.save")}
        </Button>
        <Button size="sm" onClick={() => void decide("dismiss")}>
          {t("inline.notNow")}
        </Button>
      </div>
    </div>
  );
}
