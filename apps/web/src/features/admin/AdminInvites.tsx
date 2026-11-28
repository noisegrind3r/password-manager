import type { CreatedInvite, InviteInfo, Role } from "@pm/api";
import { Banner, Button, SelectField, Spinner, TextField } from "@pm/ui";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { t } from "../../i18n/t";
import { appClipboard } from "../../lib/clipboard";
import { useVaultStore } from "../../vault/VaultProvider";
import { formatDate } from "../settings/format";
import { ReauthCancelledError, useReauth } from "../settings/reauth";
import { adminErrorMessage } from "./admin-error";

const DEFAULT_HOURS = "168";

function InviteForm({ onCreated }: { onCreated: (invite: CreatedInvite) => Promise<void> }) {
  const store = useVaultStore();
  const reauth = useReauth();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [hours, setHours] = useState(DEFAULT_HOURS);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const amount = Number(hours);
  const hoursValid = Number.isInteger(amount) && amount >= 1 && amount <= 720;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!hoursValid) return;
    setBusy(true);
    setError(null);
    try {
      const body = {
        ...(email.trim() ? { email: email.trim() } : {}),
        role,
        expiresInHours: amount,
      };
      const create = () => store.api.createInvite(body);
      // only an admin-role invite needs a fresh authentication; the server decides
      const created = role === "admin" ? await reauth(create) : await create();
      setEmail("");
      await onCreated(created);
    } catch (caught) {
      if (mounted.current && !(caught instanceof ReauthCancelledError)) {
        setError(adminErrorMessage(caught));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4">
      <TextField
        label={t("admin.invites.email")}
        type="email"
        autoComplete="off"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />
      <SelectField
        label={t("admin.invites.role")}
        value={role}
        onChange={(event) => setRole(event.target.value === "admin" ? "admin" : "user")}
        options={[
          { value: "user", label: t("admin.role.user") },
          { value: "admin", label: t("admin.role.admin") },
        ]}
      />
      <TextField
        label={t("admin.invites.hours")}
        type="number"
        min={1}
        max={720}
        required
        value={hours}
        error={hoursValid ? null : t("admin.invites.hoursRange")}
        onChange={(event) => setHours(event.target.value)}
      />
      {error ? (
        <p role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="primary" loading={busy} disabled={!hoursValid}>
          {t("admin.invites.create")}
        </Button>
      </div>
    </form>
  );
}

function CreatedLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await appClipboard.copy(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-4">
      <TextField label={t("admin.invites.link")} value={link} readOnly />
      <div className="flex items-center gap-3">
        <Button onClick={() => void copy()}>{t("admin.invites.copy")}</Button>
        {copied ? (
          <span role="status" className="text-muted text-sm">
            {t("admin.invites.copied")}
          </span>
        ) : null}
      </div>
      <p className="text-muted text-sm">{t("admin.invites.once")}</p>
    </div>
  );
}

export function AdminInvites() {
  const store = useVaultStore();
  const [invites, setInvites] = useState<InviteInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const value = await store.api.listInvites();
      if (!mounted.current) return;
      setInvites(value);
      setError(null);
    } catch (caught) {
      if (mounted.current) setError(adminErrorMessage(caught));
    }
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  async function created(invite: CreatedInvite) {
    if (mounted.current) {
      setLink({
        id: invite.id,
        url: `${window.location.origin}/register?invite=${invite.token}`,
      });
    }
    await load();
  }

  async function remove(id: string) {
    setDeleting(id);
    setError(null);
    try {
      await store.api.deleteInvite(id);
      if (mounted.current) setLink((shown) => (shown?.id === id ? null : shown));
      await load();
    } catch (caught) {
      if (mounted.current) setError(adminErrorMessage(caught));
    } finally {
      if (mounted.current) setDeleting(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4" aria-labelledby="admin-invite-new">
        <h2 id="admin-invite-new" className="font-medium text-lg">
          {t("admin.invites")}
        </h2>
        <InviteForm onCreated={created} />
        {link ? <CreatedLink link={link.url} /> : null}
      </section>
      <section className="flex flex-col gap-4" aria-labelledby="admin-invite-list">
        <h2 id="admin-invite-list" className="font-medium text-lg">
          {t("admin.invites.list")}
        </h2>
        {error ? <Banner tone="error">{error}</Banner> : null}
        {invites === null && !error ? <Spinner /> : null}
        {invites?.length === 0 ? <p className="text-muted">{t("admin.invites.empty")}</p> : null}
        {invites && invites.length > 0 ? (
          // biome-ignore lint/a11y/noRedundantRoles: Tailwind preflight removes list semantics in Safari/VoiceOver
          <ul role="list" aria-label={t("admin.invites.list")} className="flex flex-col gap-3">
            {invites.map((invite) => {
              const used = invite.usedAt !== null;
              const who = invite.email ?? t("admin.invites.anyEmail");
              return (
                <li key={invite.id} className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate">
                      {who}{" "}
                      <span className="text-muted text-sm">
                        ({t(invite.role === "admin" ? "admin.role.admin" : "admin.role.user")})
                      </span>
                    </p>
                    <p className="text-muted text-xs">
                      {t(used ? "admin.invites.used" : "admin.invites.active")},{" "}
                      {t("admin.invites.expires", { date: formatDate(invite.expiresAt) })}
                    </p>
                  </div>
                  {used ? null : (
                    <Button
                      size="sm"
                      variant="danger"
                      aria-label={t("admin.invites.deleteLabel", { email: who })}
                      loading={deleting === invite.id}
                      disabled={deleting !== null}
                      onClick={() => void remove(invite.id)}
                    >
                      {t("admin.invites.delete")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
