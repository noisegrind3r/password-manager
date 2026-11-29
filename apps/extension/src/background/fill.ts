import type { ItemPayload } from "@pm/vault";
import {
  frameAccepts,
  hotkeyChoice,
  matchItems,
  parseItemUri,
  parseTotpSecret,
  sameUsername,
  totpNow,
} from "@pm/vault";
import { z } from "zod";
import type { ScoutReport } from "../page/fields";
import type { ErrorCode, Failure } from "../shared/messages";
import type { Credentials, FillOutcome } from "./controller";

export type { ScoutReport };

type InjectionResult = chrome.scripting.InjectionResult<unknown>;
export type FrameReport = ScoutReport & { frameId: number; documentId?: string };
type UriRule = { uri: string; match: "domain" | "host" | "exact" };

const ScoutSchema = z.object({
  origin: z.string(),
  pathname: z.string(),
  hasUsername: z.boolean(),
  hasPassword: z.boolean(),
});
const InsertSchema = z.object({ filled: z.array(z.enum(["username", "password"])) });
const InsertNewPasswordSchema = z.object({ filled: z.number().int().nonnegative() });
const InsertOtpSchema = z.object({ filled: z.boolean() });

export function chooseFrame(
  reports: FrameReport[],
  uri: UriRule,
):
  | {
      frameId: number;
      documentId?: string;
      expected: { origin: string; pathname: string | null };
    }
  | { error: "no_fields" | "origin_mismatch" } {
  const candidates = reports.filter((r) => r.hasUsername || r.hasPassword);
  if (candidates.length === 0) return { error: "no_fields" };
  const accepted = candidates.filter((r) => frameAccepts(r.origin, uri));
  if (accepted.length === 0) return { error: "origin_mismatch" };
  const best = [...accepted].sort(
    (a, b) =>
      Number(b.hasPassword) - Number(a.hasPassword) ||
      Number(b.frameId === 0) - Number(a.frameId === 0) ||
      a.frameId - b.frameId,
  )[0];
  if (!best) return { error: "no_fields" };
  const target = uri.match === "exact" ? parseItemUri(uri.uri) : null;
  return {
    frameId: best.frameId,
    ...(best.documentId === undefined ? {} : { documentId: best.documentId }),
    expected: { origin: best.origin, pathname: target ? target.pathname : null },
  };
}

/** The parts of the chrome API the filler drives (a fake in tests). */
// biome-ignore lint/suspicious/noExplicitAny: func arguments differ per injection
type Injection = chrome.scripting.ScriptInjection<any[], unknown>;

export type FillerApi = {
  tabs: Pick<typeof chrome.tabs, "get" | "query">;
  scripting: {
    executeScript(injection: Injection): Promise<InjectionResult[]>;
  };
  action: Pick<typeof chrome.action, "openPopup">;
};

export type FillerDeps = {
  chrome: FillerApi;
  controller: {
    credentials(id: string): Credentials | null;
    items(): { id: string; payload: ItemPayload }[];
    store: { getSnapshot(): { state: string } } | null;
  };
  copy(text: string): Promise<void>;
  now(): number;
  /** The first-step username the tab remembers for the page's site, if any. */
  preferredUsername(tabId: number, url: string): string | null;
  /** After a successful fill; the tab remembers the record for its code field. */
  onFilled(tabId: number, itemId: string): void;
};

/** An inline session's document; its URL, not the tab's, picks the record's URI. */
type SessionTarget = { documentId: string; url: string };

export type Filler = {
  fill(itemId: string, tabId: number, target?: SessionTarget): Promise<FillOutcome>;
  fillGenerated(
    tabId: number,
    documentId: string,
    origin: string,
    password: string,
  ): Promise<{ ok: true } | Failure>;
  fillOtp(
    itemId: string,
    tabId: number,
    target: SessionTarget & { origin: string },
  ): Promise<{ ok: true } | Failure>;
  fillActiveTab(): Promise<void>;
};

const fail = (error: ErrorCode): Failure => ({ ok: false, error });

export function createFiller(deps: FillerDeps): Filler {
  const { chrome: api, controller } = deps;

  /** The tab's URL if it is a web page; null if the tab is gone or not http(s). */
  async function webUrl(tabId: number): Promise<string | null> {
    let url: string | undefined;
    try {
      url = (await api.tabs.get(tabId)).url;
    } catch {
      return null;
    }
    return url && /^https?:\/\//i.test(url) ? url : null;
  }

  /** The item's URI that best matches the page, else its first usable one. */
  function itemUri(itemId: string, url: string, creds: Credentials): UriRule | null {
    const item = controller.items().filter((i) => i.id === itemId);
    const matched = matchItems(url, item);
    const best = [...matched.thisSite, ...matched.sameDomain][0];
    if (best) return best.uri;
    // "never" records stay excluded even from a manual fill
    for (const u of creds.uris) {
      if (u.match !== "never" && parseItemUri(u.uri) !== null) {
        return { uri: u.uri, match: u.match };
      }
    }
    return null;
  }

  /** Injects page.js into one document only and runs `func` there; throws if Chrome refuses. */
  async function runInDocument(
    tabId: number,
    documentId: string,
    func: (expected: unknown, value: unknown) => unknown,
    args: [unknown, unknown],
  ): Promise<unknown> {
    const target = { tabId, documentIds: [documentId] };
    await api.scripting.executeScript({ target, files: ["page.js"] });
    const results = await api.scripting.executeScript({ target, func, args });
    return results[0]?.result;
  }

  async function fill(itemId: string, tabId: number, target?: SessionTarget): Promise<FillOutcome> {
    const creds = controller.credentials(itemId);
    if (!creds || (!creds.password && !creds.username)) return fail("not_found");
    const url = await webUrl(tabId);
    if (!url) return fail("not_fillable");
    const uri = itemUri(itemId, target?.url ?? url, creds);
    if (!uri) return fail("origin_mismatch");

    try {
      await api.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ["page.js"],
      });
    } catch {
      return fail("not_fillable");
    }

    let scouted: InjectionResult[];
    try {
      scouted = await api.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => (globalThis as unknown as { __pmPage: { scout(): unknown } }).__pmPage.scout(),
      });
    } catch {
      return fail("not_fillable");
    }
    const reports: FrameReport[] = [];
    for (const r of scouted) {
      const parsed = ScoutSchema.safeParse(r.result);
      if (parsed.success && typeof r.frameId === "number") {
        reports.push({
          ...parsed.data,
          frameId: r.frameId,
          ...(typeof r.documentId === "string" ? { documentId: r.documentId } : {}),
        });
      }
    }

    // an inline session fills only its own document, never a better frame elsewhere
    const candidates = target ? reports.filter((r) => r.documentId === target.documentId) : reports;
    const chosen = chooseFrame(candidates, uri);
    if ("error" in chosen) return fail(chosen.error);

    let inserted: InjectionResult[];
    try {
      inserted = await api.scripting.executeScript({
        // pinned to the scouted document so a navigation in between cannot redirect the fill
        target: chosen.documentId
          ? { tabId, documentIds: [chosen.documentId] }
          : { tabId, frameIds: [chosen.frameId] },
        func: (expected: unknown, values: unknown) =>
          (
            globalThis as unknown as {
              __pmPage: { insert(e: unknown, v: unknown): unknown };
            }
          ).__pmPage.insert(expected, values),
        args: [chosen.expected, { username: creds.username, password: creds.password }],
      });
    } catch {
      return fail("not_fillable");
    }
    const result = InsertSchema.safeParse(inserted[0]?.result);
    if (!result.success || result.data.filled.length === 0) return fail("no_fields");
    const { filled } = result.data;
    deps.onFilled(tabId, itemId);

    let totpCopied = false;
    if (filled.includes("password") && creds.totp) {
      try {
        const { code } = await totpNow(parseTotpSecret(creds.totp), deps.now());
        await deps.copy(code);
        totpCopied = true;
      } catch {
        // the fill itself succeeded; the code just is not on the clipboard
      }
    }
    return { ok: true, filled, totpCopied };
  }

  /** Into every new-password field of the session document; the page checks `origin` again. */
  async function fillGenerated(
    tabId: number,
    documentId: string,
    origin: string,
    password: string,
  ): Promise<{ ok: true } | Failure> {
    let answer: unknown;
    try {
      answer = await runInDocument(
        tabId,
        documentId,
        (expected, value) =>
          (
            globalThis as unknown as {
              __pmPage: { insertNewPassword(e: unknown, v: unknown): unknown };
            }
          ).__pmPage.insertNewPassword(expected, value),
        [{ origin }, password],
      );
    } catch {
      return fail("not_fillable");
    }
    const result = InsertNewPasswordSchema.safeParse(answer);
    if (!result.success || result.data.filled === 0) return fail("no_fields");
    return { ok: true };
  }

  /** The item's current code into the session document, only if its origin fits the item. */
  async function fillOtp(
    itemId: string,
    tabId: number,
    target: SessionTarget & { origin: string },
  ): Promise<{ ok: true } | Failure> {
    const { documentId, origin } = target;
    const creds = controller.credentials(itemId);
    if (!creds?.totp) return fail("not_found");
    if (!(await webUrl(tabId))) return fail("not_fillable");
    const uri = itemUri(itemId, target.url, creds);
    if (!uri || !frameAccepts(origin, uri)) return fail("origin_mismatch");
    let code: string;
    try {
      code = (await totpNow(parseTotpSecret(creds.totp), deps.now())).code;
    } catch {
      return fail("not_found");
    }
    let answer: unknown;
    try {
      answer = await runInDocument(
        tabId,
        documentId,
        (expected, value) =>
          (
            globalThis as unknown as { __pmPage: { insertOtp(e: unknown, v: unknown): unknown } }
          ).__pmPage.insertOtp(expected, value),
        [{ origin }, code],
      );
    } catch {
      return fail("not_fillable");
    }
    const result = InsertOtpSchema.safeParse(answer);
    if (!result.success || !result.data.filled) return fail("no_fields");
    return { ok: true };
  }

  /** The one "this site" record with the tab's first-step username, or null. */
  function preferredMatch(tabId: number, url: string, thisSite: { id: string }[]): string | null {
    const preferred = deps.preferredUsername(tabId, url);
    if (!preferred) return null;
    const payloads = new Map(controller.items().map((i) => [i.id, i.payload]));
    const same = thisSite.filter((m) => {
      const payload = payloads.get(m.id);
      return payload?.type === "login" && sameUsername(payload.login.username, preferred);
    });
    return same.length === 1 ? (same[0]?.id ?? null) : null;
  }

  async function fillActiveTab(): Promise<void> {
    const openPopup = () => api.action.openPopup().catch(() => {});
    const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    if (controller.store?.getSnapshot().state !== "unlocked" || !tab?.url || tab.id === undefined) {
      await openPopup();
      return;
    }
    const matched = matchItems(tab.url, controller.items());
    const choice = hotkeyChoice(matched);
    const id =
      preferredMatch(tab.id, tab.url, matched.thisSite) ??
      (choice.kind === "fill" ? choice.match.id : null);
    if (id) {
      // a failed hotkey fill is not silent: the popup shows the list and the reason
      const outcome = await fill(id, tab.id);
      if (!outcome.ok) await openPopup();
    } else await openPopup();
  }

  return { fill, fillGenerated, fillOtp, fillActiveTab };
}
