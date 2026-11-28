import Papa from "papaparse";
import { ItemPayload } from "../payload";
import { decodeHtmlEntities } from "./html-entities";
import {
  type ImportEntry,
  type ImportError,
  type ImportErrorReason,
  ImportFormatError,
  type ImportParseResult,
} from "./types";

export const LASTPASS_COLUMNS = [
  "url",
  "username",
  "password",
  "totp",
  "extra",
  "name",
  "grouping",
  "fav",
] as const;
type Column = (typeof LASTPASS_COLUMNS)[number];
export const SECURE_NOTE_URL = "http://sn";

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

function reasonFor(payload: unknown): ImportErrorReason {
  const result = ItemPayload.safeParse(payload);
  if (result.success) return "invalid";
  const path = result.error.issues[0]?.path ?? [];
  const tooBig = result.error.issues[0]?.code === "too_big";
  if (tooBig && path[0] === "name") return "name_too_long";
  if (tooBig && path[0] === "notes") return "notes_too_long";
  if (tooBig) return "field_too_long";
  return "invalid";
}

function optional(value: string): string | undefined {
  return value === "" ? undefined : value;
}

export function parseLastPassCsv(
  text: string,
  opts: { defaultUriMatch: "domain" | "host"; untitledName: string },
): ImportParseResult {
  const parsed = Papa.parse<string[]>(text.replace(/^\uFEFF/, ""), { skipEmptyLines: false });
  const [header, ...records] = parsed.data;
  if (!header) throw new ImportFormatError();
  const index = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]));
  if (!LASTPASS_COLUMNS.every((c) => index.has(c))) throw new ImportFormatError();

  const entries: ImportEntry[] = [];
  const errors: ImportError[] = [];
  records.forEach((record, i) => {
    const line = i + 2;
    if (record.every((cell) => cell.trim() === "")) return;
    const get = (column: Column) => decodeHtmlEntities(record[index.get(column) ?? -1] ?? "");
    const url = get("url").trim();
    const extra = get("extra");
    const favorite = get("fav").trim() === "1";
    const grouping = get("grouping").trim();
    const folderName = grouping === "" ? null : grouping.split("\\").join("/");
    const name = get("name").trim() || hostOf(url) || opts.untitledName;

    const candidate =
      url === SECURE_NOTE_URL
        ? {
            schemaVersion: 1,
            type: "note",
            name,
            favorite,
            ...(extra === "" ? {} : { notes: extra }),
          }
        : {
            schemaVersion: 1,
            type: "login",
            name,
            favorite,
            ...(extra === "" ? {} : { notes: extra }),
            login: {
              ...(optional(get("username")) === undefined ? {} : { username: get("username") }),
              ...(optional(get("password")) === undefined ? {} : { password: get("password") }),
              ...(optional(get("totp").trim()) === undefined ? {} : { totp: get("totp").trim() }),
              uris: url === "" ? [] : [{ uri: url, match: opts.defaultUriMatch }],
            },
            passwordHistory: [],
          };

    const checked = ItemPayload.safeParse(candidate);
    if (checked.success) entries.push({ payload: checked.data, folderName, line });
    else errors.push({ line, reason: reasonFor(candidate) });
  });
  return { entries, errors };
}
