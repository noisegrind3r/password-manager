import type { AdminUser } from "@pm/api";
import { Banner, Button, ConfirmDialog, Spinner } from "@pm/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { useVault, useVaultStore } from "../../vault/VaultProvider";
import { formatDate } from "../settings/format";
import { ReauthCancelledError, useReauth } from "../settings/reauth";
import { adminErrorMessage } from "./admin-error";

type Pending = { kind: "disable" | "delete"; user: AdminUser };

const HEAD = "px-2 py-2 font-medium";

export function AdminUsers() {
  const store = useVaultStore();
  const snapshot = useVault();
  const reauth = useReauth();
  const myId = snapshot.state === "unlocked" ? snapshot.userId : null;
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [enabling, setEnabling] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const value = await store.api.listUsers();
      if (!mounted.current) return;
      setUsers(value);
      setError(null);
    } catch (caught) {
      if (mounted.current) setError(adminErrorMessage(caught));
    }
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  async function confirm() {
    if (!pending) return;
    setDialogError(null);
    const { kind, user } = pending;
    try {
      await reauth(() =>
        kind === "disable" ? store.api.disableUser(user.id) : store.api.deleteUser(user.id),
      );
    } catch (caught) {
      if (mounted.current && !(caught instanceof ReauthCancelledError)) {
        setDialogError(adminErrorMessage(caught));
      }
      throw caught; // keeps the dialog open
    }
    await load();
  }

  async function enable(user: AdminUser) {
    setEnabling(user.id);
    setError(null);
    try {
      await store.api.enableUser(user.id);
      await load();
    } catch (caught) {
      if (mounted.current) setError(adminErrorMessage(caught));
    } finally {
      if (mounted.current) setEnabling(null);
    }
  }

  const close = (open: boolean) => {
    if (open) return;
    setPending(null);
    setDialogError(null);
  };

  const kind = pending?.kind;
  const email = pending?.user.email ?? "";

  return (
    <section className="flex flex-col gap-4" aria-labelledby="admin-users-title">
      <h2 id="admin-users-title" className="font-medium text-lg">
        {t("admin.users")}
      </h2>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {users === null && !error ? <Spinner /> : null}
      {users ? (
        <div className="overflow-x-auto">
          <table aria-label={t("admin.users")} className="w-full text-left text-sm">
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className={HEAD}>
                  {t("admin.users.email")}
                </th>
                <th scope="col" className={HEAD}>
                  {t("admin.users.role")}
                </th>
                <th scope="col" className={HEAD}>
                  {t("admin.users.twoFactor")}
                </th>
                <th scope="col" className={HEAD}>
                  {t("admin.users.activity")}
                </th>
                <th scope="col" className={HEAD}>
                  {t("admin.users.status")}
                </th>
                <th scope="col" className={HEAD}>
                  <span className="sr-only">{t("admin.users.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const disabled = user.disabledAt !== null;
                return (
                  <tr key={user.id} className="border-border border-b">
                    <td className="px-2 py-2">{user.email}</td>
                    <td className="px-2 py-2">
                      {t(user.role === "admin" ? "admin.role.admin" : "admin.role.user")}
                    </td>
                    <td className="px-2 py-2">
                      {t(user.twoFactorEnabled ? "admin.yes" : "admin.no")}
                    </td>
                    <td className="px-2 py-2">
                      {user.lastActiveAt ? formatDate(user.lastActiveAt) : t("admin.users.never")}
                    </td>
                    <td className="px-2 py-2">
                      {t(disabled ? "admin.status.disabled" : "admin.status.active")}
                    </td>
                    <td className="px-2 py-2">
                      {user.id === myId ? null : (
                        <div className="flex gap-2">
                          {disabled ? (
                            <Button
                              size="sm"
                              loading={enabling === user.id}
                              onClick={() => void enable(user)}
                            >
                              {t("admin.users.enable")}
                            </Button>
                          ) : (
                            <Button size="sm" onClick={() => setPending({ kind: "disable", user })}>
                              {t("admin.users.disable")}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setPending({ kind: "delete", user })}
                          >
                            {t("admin.users.delete")}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={close}
        title={t(kind === "delete" ? "admin.users.deleteTitle" : "admin.users.disableTitle", {
          email,
        })}
        description={
          dialogError ?? t(kind === "delete" ? "admin.users.deleteText" : "admin.users.disableText")
        }
        confirmLabel={t(kind === "delete" ? "admin.users.delete" : "admin.users.disable")}
        cancelLabel={t("common.cancel")}
        danger={kind === "delete"}
        onConfirm={confirm}
      />
    </section>
  );
}
