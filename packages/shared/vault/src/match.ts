import { parse } from "tldts";
import type { ItemPayload } from "./payload";

type MatchMode = "domain" | "host" | "exact";
export type Match = {
  id: string;
  name: string;
  favorite: boolean;
  uri: { uri: string; match: MatchMode };
};
export type MatchResult = { thisSite: Match[]; sameDomain: Match[]; domain: string | null };
export type HotkeyChoice = { kind: "fill"; match: Match } | { kind: "choose" } | { kind: "none" };

/** A record URI as a URL; scheme-less values (common after a LastPass import) get https://. */
export function parseItemUri(uri: string): URL | null {
  const trimmed = uri.trim();
  if (trimmed === "") return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") return null;
    return url;
  } catch {
    return null;
  }
}

/** eTLD+1; for IP addresses and single-label hosts (localhost) the host itself. */
export function siteOf(url: URL): string {
  const parsed = parse(url.hostname, { allowPrivateDomains: true });
  if (parsed.isIp) return url.hostname;
  return parsed.domain ?? url.hostname;
}

function sameHostAndPort(page: URL, target: URL): boolean {
  return page.hostname === target.hostname && page.port === target.port;
}

/** null when the URI does not match; otherwise whether it belongs in "this site". */
function groupFor(page: URL, mode: MatchMode, target: URL): "thisSite" | "sameDomain" | null {
  if (mode === "exact") {
    return page.origin === target.origin && page.pathname === target.pathname ? "thisSite" : null;
  }
  if (mode === "host") return sameHostAndPort(page, target) ? "thisSite" : null;
  if (page.port !== target.port || siteOf(page) !== siteOf(target)) return null;
  return page.hostname === target.hostname ? "thisSite" : "sameDomain";
}

const byFavoriteThenName = (a: Match, b: Match) =>
  Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name, "ru");

export function matchItems(
  pageUrl: string,
  items: { id: string; payload: ItemPayload }[],
): MatchResult {
  let page: URL;
  try {
    page = new URL(pageUrl);
  } catch {
    return { thisSite: [], sameDomain: [], domain: null };
  }
  if (page.protocol !== "http:" && page.protocol !== "https:") {
    return { thisSite: [], sameDomain: [], domain: null };
  }
  const thisSite: Match[] = [];
  const sameDomain: Match[] = [];
  for (const { id, payload } of items) {
    if (payload.type !== "login") continue;
    let best: { group: "thisSite" | "sameDomain"; uri: Match["uri"] } | null = null;
    for (const entry of payload.login.uris) {
      if (entry.match === "never") continue;
      const target = parseItemUri(entry.uri);
      if (!target) continue;
      // same rule as frameAccepts: no https -> http downgrade (scheme-less records count as https)
      if (target.protocol === "https:" && page.protocol !== "https:") continue;
      const group = groupFor(page, entry.match, target);
      if (group === "thisSite") {
        best = { group, uri: { uri: entry.uri, match: entry.match } };
        break;
      }
      if (group === "sameDomain" && !best)
        best = { group, uri: { uri: entry.uri, match: entry.match } };
    }
    if (!best) continue;
    const match = { id, name: payload.name, favorite: payload.favorite, uri: best.uri };
    (best.group === "thisSite" ? thisSite : sameDomain).push(match);
  }
  thisSite.sort(byFavoriteThenName);
  sameDomain.sort(byFavoriteThenName);
  return { thisSite, sameDomain, domain: siteOf(page) };
}

export function hotkeyChoice(result: MatchResult): HotkeyChoice {
  const first = result.thisSite.length > 0 ? result.thisSite : result.sameDomain;
  if (first.length === 0) return { kind: "none" };
  const only = first[0];
  return first.length === 1 && only ? { kind: "fill", match: only } : { kind: "choose" };
}

/** May credentials for `uri` be written into a frame whose origin is `frameOrigin`? */
export function frameAccepts(frameOrigin: string, uri: Match["uri"]): boolean {
  let frame: URL;
  try {
    frame = new URL(frameOrigin);
  } catch {
    return false;
  }
  if (frame.protocol !== "http:" && frame.protocol !== "https:") return false;
  const target = parseItemUri(uri.uri);
  if (!target) return false;
  if (target.protocol === "https:" && frame.protocol !== "https:") return false;
  if (uri.match === "exact") return frame.origin === target.origin;
  if (uri.match === "host") return sameHostAndPort(frame, target);
  return frame.port === target.port && siteOf(frame) === siteOf(target);
}
