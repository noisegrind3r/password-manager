import type { ConflictError, VaultItem } from "@pm/client";
import { Button, Dialog } from "@pm/ui";
import { useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";

type Summary = { name: string; login?: string };

function SummaryBlock({ title, summary }: { title: string; summary: Summary }) {
  return (
    <div>
      <div className="text-muted text-xs">{title}</div>
      <div className="font-medium">{summary.name}</div>
      {summary.login ? <div className="text-muted">{summary.login}</div> : null}
    </div>
  );
}

function theirsSummary(theirs: VaultItem): Summary {
  if (theirs.status !== "ok") return { name: t("vault.corrupt") };
  return {
    name: theirs.payload.name,
    login: theirs.payload.type === "login" ? theirs.payload.login.username : undefined,
  };
}

/** The ConflictError lives only in the page's state; it is never logged or serialised. */
export function ConflictDialog({
  error,
  onResolved,
  onDismiss,
}: {
  error: ConflictError;
  onResolved: (id: string) => void;
  onDismiss: () => void;
}) {
  const store = useVaultStore();
  const snapshot = useVault();
  const online = snapshot.state === "unlocked" && snapshot.online;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { conflict } = error;
  if (conflict.kind !== "item") return null;
  const mine = conflict.mine.payload;

  const resolve = async (choice: "mine" | "theirs") => {
    setBusy(true);
    setFailure(null);
    try {
      await store.resolveConflict(error, choice);
      onResolved(conflict.id);
    } catch (caught) {
      setFailure(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onDismiss();
      }}
      title={t("conflict.title")}
    >
      <div className="flex flex-col gap-4 text-sm">
        <SummaryBlock
          title={t("conflict.mine")}
          summary={{
            name: mine.name,
            login: mine.type === "login" ? mine.login.username : undefined,
          }}
        />
        <div>
          <SummaryBlock title={t("conflict.theirs")} summary={theirsSummary(conflict.theirs)} />
          <div className="text-muted">
            {t("conflict.changedAt", {
              date: new Date(conflict.theirs.updatedAt).toLocaleString("ru"),
            })}
          </div>
        </div>
        {failure ? (
          <p role="alert" className="text-danger">
            {failure}
          </p>
        ) : null}
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy || !online} onClick={() => void resolve("mine")}>
            {t("conflict.keepMine")}
          </Button>
          <Button disabled={busy || !online} onClick={() => void resolve("theirs")}>
            {t("conflict.takeTheirs")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
