import type { ConflictError } from "@pm/client";
import { ConfirmDialog, useToast } from "@pm/ui";
import { ArrowLeft } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { t } from "../../i18n/t";
import { errorMessage } from "../../lib/errors";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { ConflictDialog } from "./ConflictDialog";
import { ItemEditor } from "./ItemEditor";
import { ItemList } from "./ItemList";
import { ItemView } from "./ItemView";
import { filterItems, type VaultView } from "./item-filter";

const TITLES: Record<VaultView, "vault.title" | "nav.favorites" | "nav.trash"> = {
  all: "vault.title",
  folder: "vault.title",
  favorites: "nav.favorites",
  trash: "nav.trash",
};

/** The item (`?item=`), the editor (`?edit=1`) and new-item form (`?new=`) all live in the URL. */
export function VaultPage({ view }: { view: VaultView }) {
  const store = useVaultStore();
  const snapshot = useVault();
  const toast = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { folderId } = useParams();
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");
  const [conflict, setConflict] = useState<ConflictError | null>(null);
  const [purgeId, setPurgeId] = useState<string | null>(null);

  const allItems = snapshot.state === "unlocked" ? snapshot.items : [];
  const items = useMemo(
    () => filterItems(allItems, view, query, folderId),
    [allItems, view, query, folderId],
  );

  const selectedId = params.get("item");
  const editing = params.get("edit") === "1";
  const selected = selectedId ? allItems.find((item) => item.id === selectedId) : undefined;
  // Only live, readable items can be edited.
  const editable =
    selected !== undefined && selected.status === "ok" && selected.deletedAt === null;
  const editorBroken = editing && selectedId !== null && !editable;
  const selectedMissing = selected === undefined;

  const unlocked = snapshot.state === "unlocked";
  const wasEditable = useRef(false);
  // The item under edit was purged, trashed or became unreadable during a sync. The toast fires
  // only on that transition; a stale link just drops `edit` silently.
  useEffect(() => {
    if (!unlocked) return;
    if (!editing) {
      wasEditable.current = false;
      return;
    }
    if (editable) {
      wasEditable.current = true;
      return;
    }
    if (!editorBroken) return;
    navigate(
      {
        pathname,
        search: selectedMissing || !selectedId ? "" : `?item=${encodeURIComponent(selectedId)}`,
      },
      { replace: true },
    );
    if (wasEditable.current) toast(t("vault.changedElsewhere"));
    wasEditable.current = false;
  }, [
    unlocked,
    editing,
    editable,
    editorBroken,
    selectedMissing,
    selectedId,
    pathname,
    navigate,
    toast,
  ]);

  // The viewed folder was deleted on another device.
  const folderGone =
    unlocked &&
    view === "folder" &&
    !snapshot.folders.some((folder) => folder.id === folderId && folder.deletedAt === null);
  useEffect(() => {
    if (folderGone) navigate("/vault", { replace: true });
  }, [folderGone, navigate]);

  if (snapshot.state !== "unlocked") return null;

  const online = snapshot.online;
  const newType =
    params.get("new") === "note" ? "note" : params.get("new") === "login" ? "login" : null;
  const detailOpen = newType !== null || selected !== undefined;

  const show = (id: string) => navigate({ pathname, search: `?item=${encodeURIComponent(id)}` });
  const close = () => navigate({ pathname, search: "" });

  const trash = async (id: string) => {
    try {
      await store.trashItem(id);
      close();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const restore = async (id: string) => {
    try {
      await store.restoreItem(id);
      close();
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const purge = async (id: string) => {
    try {
      await store.purgeItem(id);
      close();
    } catch (error) {
      // the dialog closes first: toasts are invisible under a native modal
      setPurgeId(null);
      toast(errorMessage(error), "error");
    }
  };

  const liveCount = snapshot.items.filter((item) => item.deletedAt === null).length;
  let emptyText = t("vault.empty");
  if (view === "trash")
    emptyText = query.trim() === "" ? t("vault.emptyTrash") : t("vault.noMatches");
  else if (liveCount > 0) {
    if (query.trim() !== "") emptyText = t("vault.noMatches");
    else if (view === "favorites") emptyText = t("vault.emptyFavorites");
    else if (view === "folder") emptyText = t("vault.emptyFolder");
  }

  let detail = <p className="text-muted text-sm">{t("vault.select")}</p>;
  if (newType) {
    detail = (
      <ItemEditor
        key={`new-${newType}`}
        target={{ kind: "create", type: newType }}
        onSaved={show}
        onCancel={close}
        onConflict={setConflict}
      />
    );
  } else if (selected) {
    detail =
      editing && editable ? (
        <ItemEditor
          key={`edit-${selected.id}`}
          target={{ kind: "edit", item: selected }}
          onSaved={show}
          onCancel={() => show(selected.id)}
          onConflict={setConflict}
        />
      ) : (
        <ItemView
          key={selected.id}
          item={selected}
          online={online}
          onEdit={() =>
            navigate({ pathname, search: `?item=${encodeURIComponent(selected.id)}&edit=1` })
          }
          onTrash={() => void trash(selected.id)}
          onRestore={() => void restore(selected.id)}
          onPurge={() => setPurgeId(selected.id)}
        />
      );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 md:grid md:grid-cols-[20rem_1fr]">
      <h1 className="sr-only">{t(TITLES[view])}</h1>
      <section className={detailOpen ? "hidden md:flex md:flex-col" : "flex flex-col"}>
        <ItemList
          items={items}
          query={query}
          onQueryChange={setQuery}
          selectedId={selectedId}
          online={online}
          emptyText={emptyText}
          onNew={(type) => navigate({ pathname, search: `?new=${type}` })}
        />
      </section>
      <section className={detailOpen ? "block" : "hidden md:block"}>
        {detailOpen ? (
          <Link
            to={{ pathname, search: "" }}
            className="mb-3 inline-flex items-center gap-1 text-accent text-sm md:hidden"
          >
            <ArrowLeft className="size-4" />
            {t("vault.back")}
          </Link>
        ) : null}
        {detail}
      </section>
      {purgeId ? (
        <ConfirmDialog
          open
          danger
          confirmDisabled={!online}
          onOpenChange={(open) => !open && setPurgeId(null)}
          title={t("item.purgeTitle")}
          description={t("item.purgeText")}
          confirmLabel={t("common.delete")}
          cancelLabel={t("common.cancel")}
          onConfirm={() => purge(purgeId)}
        />
      ) : null}
      {conflict ? (
        <ConflictDialog
          error={conflict}
          onResolved={(id) => {
            setConflict(null);
            show(id);
          }}
          onDismiss={() => setConflict(null)}
        />
      ) : null}
    </div>
  );
}
