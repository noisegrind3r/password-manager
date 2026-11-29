import type { ItemPayload } from "@pm/vault";
import {
  frameAccepts,
  hotkeyChoice,
  matchItems,
  parseItemUri,
  parseTotpSecret,
  totpNow,
} from "@pm/vault";
import { z } from "zod";
import type { ScoutReport } from "../page/fields";
import type { ErrorCode } from "../shared/messages";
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
};

const fail = (error: ErrorCode): FillOutcome => ({ ok: false, error });

export function createFiller(deps: FillerDeps): {
  fill(itemId: string, tabId: number): Promise<FillOutcome>;
  fillActiveTab(): Promise<void>;
} {
  const { chrome: api, controller } = deps;

  async function fill(itemId: string, tabId: number): Promise<FillOutcome> {
    const creds = controller.credentials(itemId);
    if (!creds || (!creds.password && !creds.username)) return fail("not_found");
    let url: string | undefined;
    try {
      url = (await api.tabs.get(tabId)).url;
    } catch {
      return fail("not_fillable");
    }
    if (!url || !/^https?:\/\//i.test(url)) return fail("not_fillable");

    const item = controller.items().filter((i) => i.id === itemId);
    const matched = matchItems(url, item);
    const best = [...matched.thisSite, ...matched.sameDomain][0];
    let uri: UriRule | null = best ? best.uri : null;
    if (!uri) {
      // "never" records stay excluded even from a manual fill
      for (const u of creds.uris) {
        if (u.match !== "never" && parseItemUri(u.uri) !== null) {
          uri = { uri: u.uri, match: u.match };
          break;
        }
      }
    }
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

    const chosen = chooseFrame(reports, uri);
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

  async function fillActiveTab(): Promise<void> {
    const openPopup = () => api.action.openPopup().catch(() => {});
    const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
    if (controller.store?.getSnapshot().state !== "unlocked" || !tab?.url || tab.id === undefined) {
      await openPopup();
      return;
    }
    const choice = hotkeyChoice(matchItems(tab.url, controller.items()));
    if (choice.kind === "fill") {
      // a failed hotkey fill is not silent: the popup shows the list and the reason
      const outcome = await fill(choice.match.id, tab.id);
      if (!outcome.ok) await openPopup();
    } else await openPopup();
  }

  return { fill, fillActiveTab };
}
