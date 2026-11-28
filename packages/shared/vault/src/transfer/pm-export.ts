import { DEFAULT_KDF_PARAMS, KdfParams } from "@pm/api";
import {
  CryptoError,
  decryptBlob,
  deriveMasterKey,
  encryptBlob,
  fromBase64,
  randomBytes,
  SALT_BYTES,
  toBase64,
  utf8Decode,
  utf8Encode,
  wipe,
} from "@pm/crypto";
import { z } from "zod";
import { ItemPayload } from "../payload";
import {
  ExportPasswordError,
  type ExportSnapshot,
  type ImportEntry,
  ImportFormatError,
} from "./types";

const AAD = "pm-export:v1";

const Envelope = z.object({
  format: z.literal("pm-export"),
  version: z.literal(1),
  kdf: z.object({ salt: z.string().min(1), params: KdfParams }),
  data: z.string().min(1),
});

const Snapshot = z.object({
  folders: z.array(z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(500) })),
  items: z.array(
    z.object({ folderId: z.string().min(1).max(100).nullable(), payload: ItemPayload }),
  ),
});

export function sealPmExport(snapshot: ExportSnapshot, password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const key = deriveMasterKey(password, salt, DEFAULT_KDF_PARAMS);
  try {
    const body = JSON.stringify({ folders: snapshot.folders, items: snapshot.items });
    const data = encryptBlob(key, utf8Encode(body), AAD);
    return JSON.stringify(
      {
        format: "pm-export",
        version: 1,
        kdf: { salt: toBase64(salt), params: DEFAULT_KDF_PARAMS },
        data,
      },
      null,
      2,
    );
  } finally {
    wipe(key);
  }
}

export function openPmExport(text: string, password: string): ExportSnapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ImportFormatError();
  }
  const envelope = Envelope.safeParse(raw); // KdfParams bounds are checked here, before Argon2
  if (!envelope.success) throw new ImportFormatError();
  let salt: Uint8Array;
  try {
    salt = fromBase64(envelope.data.kdf.salt);
  } catch {
    throw new ImportFormatError();
  }
  if (salt.length !== SALT_BYTES) throw new ImportFormatError();

  const key = deriveMasterKey(password, salt, envelope.data.kdf.params);
  let plaintext: string;
  try {
    plaintext = utf8Decode(decryptBlob(key, envelope.data.data, AAD));
  } catch (error) {
    if (error instanceof CryptoError) throw new ExportPasswordError();
    throw error;
  } finally {
    wipe(key);
  }

  let body: unknown;
  try {
    body = JSON.parse(plaintext);
  } catch {
    throw new ImportFormatError();
  }
  const snapshot = Snapshot.safeParse(body);
  if (!snapshot.success) throw new ImportFormatError();
  return snapshot.data;
}

/** Turns a decrypted export into import entries; `line` is the 1-based item index. */
export function snapshotToEntries(snapshot: ExportSnapshot): ImportEntry[] {
  const names = new Map(snapshot.folders.map((f) => [f.id, f.name]));
  return snapshot.items.map((item, i) => ({
    payload: item.payload,
    folderName: item.folderId ? (names.get(item.folderId) ?? null) : null,
    line: i + 1,
  }));
}
