import { IconButton, useToast } from "@pm/ui";
import { Copy } from "lucide-react";
import { t } from "../../i18n/t";
import { appClipboard } from "../../lib/clipboard";

/** Copies through appClipboard (auto-clears after 30 s) and tells the user. */
export function CopyButton({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  const copy = async () => {
    try {
      await appClipboard.copy(text);
      toast(t("vault.copied"), "success");
    } catch {
      toast(t("vault.copyFailed"), "error");
    }
  };
  return (
    <IconButton label={label} size="sm" variant="ghost" onClick={() => void copy()}>
      <Copy className="size-4" />
    </IconButton>
  );
}
