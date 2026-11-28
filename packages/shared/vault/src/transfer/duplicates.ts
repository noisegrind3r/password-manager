import { getDomain, parse } from "tldts";
import type { ItemPayload } from "../payload";
import type { ImportEntry } from "./types";

/** eTLD+1 of a URI; for IP addresses and single-label hosts (localhost) the host itself. */
export function registrableDomain(uri: string): string | null {
  const parsed = parse(uri);
  if (!parsed.hostname) return null;
  if (parsed.isIp) return parsed.hostname;
  return getDomain(uri) ?? parsed.hostname;
}

function keyOf(payload: ItemPayload): string | null {
  if (payload.type !== "login") return null;
  const username = payload.login.username?.trim().toLowerCase();
  const first = payload.login.uris[0]?.uri;
  if (!username || !first) return null;
  const domain = registrableDomain(first);
  return domain ? `${domain}\u0000${username}` : null;
}

/** Indexes of entries that duplicate a live vault login or an earlier entry of the same file. */
export function findDuplicates(entries: ImportEntry[], existing: ItemPayload[]): Set<number> {
  const seen = new Set<string>();
  for (const payload of existing) {
    const key = keyOf(payload);
    if (key) seen.add(key);
  }
  const duplicates = new Set<number>();
  entries.forEach((entry, i) => {
    const key = keyOf(entry.payload);
    if (!key) return;
    if (seen.has(key)) duplicates.add(i);
    else seen.add(key);
  });
  return duplicates;
}
