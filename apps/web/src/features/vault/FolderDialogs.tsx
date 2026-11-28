import { ConflictError, type VaultFolder } from "@pm/client";
import { Button, ConfirmDialog, Dialog, TextField, useToast } from "@pm/ui";
import { type FormEvent, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";

export type FolderDialogState =
  | { kind: "create" }
  | { kind: "rename"; folder: VaultFolder }
  | { kind: "delete"; folder: VaultFolder }
  | null;

export const folderLabel = (folder: VaultFolder) => folder.name ?? t("folders.unnamed");

function NameForm({
  initial,
  submitLabel,
  online,
  onSubmit,
  onCancel,
}: {
  initial: string;
  online: boolean;
  submitLabel: string;
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === "") {
      setError(t("folders.nameRequired"));
      return;
    }
    setError(null);
    setFailure(null);
    setBusy(true);
    try {
      await onSubmit(trimmed);
    } catch (caught) {
      setFailure(errorMessage(caught));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
      <TextField
        label={t("folders.name")}
        value={name}
        error={error}
        autoFocus
        onChange={(event) => setName(event.target.value)}
      />
      {/* No toasts inside a native dialog: failures are plain text. */}
      {failure ? (
        <p role="alert" className="text-danger text-sm">
          {failure}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel} disabled={busy}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!online}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** Create, rename and delete dialogs for folders; only one is open at a time. */
export function FolderDialogs({
  state,
  onClose,
}: {
  state: FolderDialogState;
  onClose: () => void;
}) {
  const store = useVaultStore();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const snapshot = useVault();
  const online = snapshot.state === "unlocked" && snapshot.online;

  if (state?.kind === "create") {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()} title={t("folders.new")}>
        <NameForm
          online={online}
          initial=""
          submitLabel={t("folders.create")}
          onCancel={onClose}
          onSubmit={async (name) => {
            await store.createFolder(name);
            onClose();
          }}
        />
      </Dialog>
    );
  }

  if (state?.kind === "rename") {
    const { folder } = state;
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()} title={t("folders.renameTitle")}>
        <NameForm
          online={online}
          initial={folder.name ?? ""}
          submitLabel={t("common.save")}
          onCancel={onClose}
          onSubmit={async (name) => {
            try {
              await store.renameFolder(folder.id, name);
              onClose();
            } catch (error) {
              if (!(error instanceof ConflictError) || error.conflict.kind !== "folder")
                throw error;
              await store.resolveConflict(error, "theirs");
              onClose();
              toast(t("folders.renamedElsewhere"));
            }
          }}
        />
      </Dialog>
    );
  }

  if (state?.kind === "delete") {
    const { folder } = state;
    return (
      <ConfirmDialog
        open
        danger
        confirmDisabled={!online}
        onOpenChange={(open) => !open && onClose()}
        title={t("folders.deleteTitle", { name: folderLabel(folder) })}
        description={t("folders.deleteText")}
        confirmLabel={t("folders.delete")}
        cancelLabel={t("common.cancel")}
        onConfirm={async () => {
          try {
            await store.deleteFolder(folder.id);
            if (pathname === `/vault/folder/${folder.id}`) navigate("/vault");
          } catch (error) {
            // the dialog is closed first: toasts are invisible under a native modal
            onClose();
            toast(errorMessage(error), "error");
          }
        }}
      />
    );
  }

  return null;
}
