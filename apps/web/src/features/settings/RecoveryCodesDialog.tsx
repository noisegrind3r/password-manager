import { Button, Dialog } from "@pm/ui";
import { useState } from "react";
import { t } from "../../i18n/t";
import { appClipboard } from "../../lib/clipboard";

function download(codes: string[]) {
  const url = URL.createObjectURL(new Blob([`${codes.join("\n")}\n`], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "recovery-codes.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Shown once. The codes live only in the caller's state until the dialog is closed. */
export function RecoveryCodesDialog({
  codes,
  onClose,
}: {
  codes: string[] | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (!codes) return;
    try {
      await appClipboard.copy(codes.join("\n"));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const close = () => {
    setCopied(false);
    onClose();
  };

  return (
    <Dialog
      open={codes !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("security.recovery")}
      description={t("security.recovery.text")}
    >
      {/* biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver */}
      <ol role="list" data-testid="recovery-codes" className="grid grid-cols-2 gap-2 font-mono">
        {(codes ?? []).map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ol>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        {copied ? (
          <span role="status" className="mr-auto text-muted text-sm">
            {t("security.recovery.copied")}
          </span>
        ) : null}
        <Button onClick={() => void copy()}>{t("security.recovery.copy")}</Button>
        <Button onClick={() => codes && download(codes)}>{t("security.recovery.download")}</Button>
        <Button variant="primary" onClick={close}>
          {t("common.done")}
        </Button>
      </div>
    </Dialog>
  );
}
