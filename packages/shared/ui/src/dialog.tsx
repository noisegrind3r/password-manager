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
  /** While true a close request is refused and the native dialog is kept (or put back) open. */
  closeBlocked?: boolean;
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
  closeBlocked,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const openRef = useRef(open);
  const blockedRef = useRef(closeBlocked);
  blockedRef.current = closeBlocked;
  useEffect(() => {
    openRef.current = open;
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
      onClose={() => {
        // a native close (e.g. a double Escape through the close watcher) while blocked
        if (openRef.current && blockedRef.current) {
          if (!ref.current?.open) ref.current?.showModal();
          return;
        }
        // a close we caused through the prop is already reported by the parent
        if (openRef.current) onOpenChange(false);
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (blockedRef.current) {
          if (!ref.current?.open) ref.current?.showModal();
          return;
        }
        onOpenChange(false);
      }}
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
  confirmDisabled?: boolean;
  /** Shown inside the dialog, e.g. why a throwing onConfirm kept it open. */
  error?: string | null;
  /** Reports its own errors; a thrown error keeps the dialog open. */
  onConfirm: () => Promise<void> | void;
};

export function ConfirmDialog({
  confirmLabel,
  cancelLabel,
  danger,
  confirmDisabled,
  error,
  onConfirm,
  ...dialog
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const setBusyBoth = (value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  };
  // while the confirm action runs, every close request (Escape, cancel, native close) is ignored
  const onOpenChange = (next: boolean) => {
    if (!next && busyRef.current) return;
    dialog.onOpenChange(next);
  };
  return (
    <Dialog {...dialog} onOpenChange={onOpenChange} closeBlocked={busy}>
      {error ? (
        <p role="alert" className="mb-3 text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={() => onOpenChange(false)} disabled={busy}>
          {cancelLabel}
        </Button>
        <Button
          variant={danger ? "danger" : "primary"}
          loading={busy}
          disabled={confirmDisabled}
          onClick={async () => {
            setBusyBoth(true);
            try {
              await onConfirm();
            } catch {
              // stays open; the caller has shown the error
              setBusyBoth(false);
              return;
            }
            setBusyBoth(false);
            onOpenChange(false);
          }}
        >
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}
