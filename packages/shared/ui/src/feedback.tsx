import type { ReactNode } from "react";
import { cn } from "./cn";

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block size-5 animate-spin rounded-full border-2 border-current border-t-transparent",
        className,
      )}
    />
  );
}

const TONES = {
  info: "border-border bg-surface-2 text-fg",
  warning: "border-warning/40 bg-warning/10 text-fg",
  error: "border-danger/40 bg-danger/10 text-fg",
} as const;

export function Banner({
  tone = "info",
  children,
  action,
  className,
}: {
  tone?: keyof typeof TONES;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm",
        TONES[tone],
        className,
      )}
    >
      <div>{children}</div>
      {action}
    </div>
  );
}
