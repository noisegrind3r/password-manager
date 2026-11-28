import { IconButton } from "@pm/ui";
import { Eye, EyeOff } from "lucide-react";
import { useId, useState } from "react";
import { t } from "../../i18n/t";
import { CopyButton } from "./CopyButton";

const MASK = "••••••••";

type Entry = { password: string; changedAt: string };

export function PasswordHistory({ entries }: { entries: readonly Entry[] }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const regionId = useId();
  const toggle = (index: number) =>
    setShown((current) => {
      const next = new Set(current);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((v) => !v)}
        className="text-accent text-sm underline"
      >
        {t("item.history")}
      </button>
      {open ? (
        <div id={regionId} data-testid="password-history" className="mt-2">
          <ul className="flex flex-col gap-2">
            {entries.map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: entries have no id and are static
              <li key={index} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 break-all font-mono text-sm">
                  {shown.has(index) ? entry.password : MASK}
                </span>
                <span className="text-muted text-xs">
                  {t("item.historyChanged", {
                    date: new Date(entry.changedAt).toLocaleString("ru"),
                  })}
                </span>
                <IconButton
                  label={shown.has(index) ? t("common.hide") : t("common.show")}
                  size="sm"
                  variant="ghost"
                  onClick={() => toggle(index)}
                >
                  {shown.has(index) ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </IconButton>
                <CopyButton label={t("common.copy")} text={entry.password} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
