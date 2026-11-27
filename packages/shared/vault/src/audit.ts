import type { ItemPayload } from "./payload";
import { passwordStrength } from "./strength";

export type AuditInput = {
  id: string;
  deletedAt: string | null;
  createdAt: string;
  payload: ItemPayload;
};

export type AuditResult = { weak: string[]; reused: string[]; old: string[] };

const OLD_AFTER_MS = 365 * 86_400_000;

/** Only active login items with a password are audited. */
export async function auditVault(items: AuditInput[], nowMs: number): Promise<AuditResult> {
  const logins = items.flatMap((item) => {
    if (item.deletedAt !== null || item.payload.type !== "login") return [];
    const password = item.payload.login.password;
    return password ? [{ item, payload: item.payload, password }] : [];
  });

  const scores = new Map<string, number>();
  const weak: string[] = [];
  for (const { item, payload, password } of logins) {
    const inputs = [payload.name, payload.login.username ?? ""].filter(Boolean);
    const cacheKey = `${password}\u0000${inputs.join("\u0000")}`;
    let score = scores.get(cacheKey);
    if (score === undefined) {
      score = await passwordStrength(password, inputs);
      scores.set(cacheKey, score);
    }
    if (score < 3) weak.push(item.id);
  }

  const byPassword = new Map<string, string[]>();
  for (const { item, password } of logins) {
    byPassword.set(password, [...(byPassword.get(password) ?? []), item.id]);
  }
  const reused = [...byPassword.values()].filter((ids) => ids.length > 1).flat();

  const old = logins
    .filter(({ item, payload }) => {
      const changedAt = payload.passwordHistory[0]?.changedAt ?? item.createdAt;
      return nowMs - Date.parse(changedAt) > OLD_AFTER_MS;
    })
    .map(({ item }) => item.id);

  return { weak, reused, old };
}
