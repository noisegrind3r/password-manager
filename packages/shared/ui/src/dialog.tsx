import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "./button";
import { cn } from "./cn";

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  className?: string;
};

/**
 * Native modal <dialog>: focus trap, Escape, inert background and focus return come from the
 * browser, and nothing injects <style> (strict CSP). Radix portals do not render above it, so no
 * Popover/Menu/Tooltip/Toast inside. Content mounts only while open, so forms reset on reopen.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={() => onOpenChange(false)}
      onKeyDown={(event) => {
        // Escape is routed through the controlled prop so synthetic key events close it too
        if (event.key === "Escape") {
          event.preventDefault();
          onOpenChange(false);
        }
      }}
      className={cn(
        "m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-6 text-fg shadow-xl backdrop:bg-black/50",
        className,
      )}
    >
      {open ? (
        <>
          <h2 id={titleId} className="font-semibold text-lg">
            {title}
          </h2>
          {description ? (
            <p id={descriptionId} className="mt-1 text-muted text-sm">
              {description}
            </p>
          ) : null}
          <div className="mt-4">{children}</div>
        </>
      ) : null}
    </dialog>
  );
}

export type ConfirmDialogProps = Omit<DialogProps, "children"> & {
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  /** Reports its own errors; a thrown error keeps the dialog open. */
  onConfirm: () => Promise<void> | void;
};

export function ConfirmDialog({
  confirmLabel,
  cancelLabel,
  danger,
  onConfirm,
  ...dialog
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog {...dialog}>
      <div className="flex justify-end gap-2">
        <Button onClick={() => dialog.onOpenChange(false)} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
              dialog.onOpenChange(false);
            } catch {
              // stays open; the caller has shown the error
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
