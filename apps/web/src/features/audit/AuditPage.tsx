import type { VaultItem } from "@pm/client";
import { Banner, Button, Spinner } from "@pm/ui";
import { type AuditResult, auditVault } from "@pm/vault";
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault } from "../../vault/VaultProvider";
import { type AuditEntry, AuditSection } from "./AuditSection";
import { auditSignature } from "./audit-signature";
import { useLeakCheck } from "./use-leak-check";

const NO_ITEMS: readonly VaultItem[] = [];

export function AuditPage() {
  const snapshot = useVault();
  const items = snapshot.state === "unlocked" ? snapshot.items : NO_ITEMS;
  const signature = useMemo(() => auditSignature(items), [items]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [result, setResult] = useState<AuditResult | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const leak = useLeakCheck(items, signature);

  // biome-ignore lint/correctness/useExhaustiveDependencies: signature is the content trigger; items are read via ref
  useEffect(() => {
    let active = true;
    setResult(null);
    setAuditError(null);
    const input = itemsRef.current.flatMap((item) =>
      item.status === "ok"
        ? [
            {
              id: item.id,
              deletedAt: item.deletedAt,
              createdAt: item.createdAt,
              payload: item.payload,
            },
          ]
        : [],
    );
    auditVault(input, Date.now()).then(
      (next) => {
        if (active) setResult(next);
      },
      (caught: unknown) => {
        if (active) setAuditError(errorMessage(caught));
      },
    );
    return () => {
      active = false;
    };
  }, [signature]);

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) if (item.status === "ok") map.set(item.id, item.payload.name);
    return map;
  }, [items]);

  const entries = (ids: readonly string[]): AuditEntry[] =>
    ids.flatMap((id) => {
      const name = names.get(id);
      return name === undefined ? [] : [{ id, name }];
    });

  const { state } = leak;

  return (
    <div className="flex flex-col gap-6 p-6">
      <h1 className="font-semibold text-2xl">{t("audit.title")}</h1>
      {auditError !== null ? (
        <Banner tone="error">{auditError}</Banner>
      ) : result === null ? (
        <p className="flex items-center gap-2 text-muted text-sm" role="status">
          <Spinner />
          {t("audit.running")}
        </p>
      ) : (
        <>
          <AuditSection id="audit-weak" title={t("audit.weak")} entries={entries(result.weak)} />
          <AuditSection
            id="audit-reused"
            title={t("audit.reused")}
            entries={entries(result.reused)}
          />
          <AuditSection id="audit-old" title={t("audit.old")} entries={entries(result.old)} />
        </>
      )}
      <div className="flex items-center gap-3">
        <Button onClick={() => void leak.start()} disabled={state.running}>
          {t("audit.checkLeaks")}
        </Button>
        {state.running ? (
          <span role="status" className="text-muted text-sm">
            {t("audit.progress", { done: state.done, total: state.total })}
          </span>
        ) : null}
      </div>
      {state.failed ? <Banner tone="error">{t("audit.leakError")}</Banner> : null}
      {state.leakedIds ? (
        <AuditSection
          id="audit-leaked"
          title={t("audit.leaked")}
          entries={entries(state.leakedIds)}
        />
      ) : null}
    </div>
  );
}
