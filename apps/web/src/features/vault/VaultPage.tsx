import type { ConflictError } from "@pm/client";
import { useToast } from "@pm/ui";
import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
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

  const allItems = snapshot.state === "unlocked" ? snapshot.items : [];
  const items = useMemo(
    () => filterItems(allItems, view, query, folderId),
    [allItems, view, query, folderId],
  );
  if (snapshot.state !== "unlocked") return null;

  const selectedId = params.get("item");
  const newType =
    params.get("new") === "note" ? "note" : params.get("new") === "login" ? "login" : null;
  const editing = params.get("edit") === "1";
  const selected = selectedId ? snapshot.items.find((item) => item.id === selectedId) : undefined;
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
      editing && selected.status === "ok" ? (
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
          readOnly={selected.deletedAt !== null}
          onEdit={() =>
            navigate({ pathname, search: `?item=${encodeURIComponent(selected.id)}&edit=1` })
          }
          onTrash={() => void trash(selected.id)}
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
