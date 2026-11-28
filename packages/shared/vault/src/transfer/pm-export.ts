import { DEFAULT_KDF_PARAMS, KdfParams, MAX_BATCH_ITEMS } from "@pm/api";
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

// Tighter ceiling than the account KDF: a file from an untrusted source must not be able to pin
// the tab with huge Argon2 work. We always seal with DEFAULT_KDF_PARAMS (m 65536, t 3): 4x headroom.
const ExportKdfParams = KdfParams.refine((p) => p.m <= 262_144 && p.t <= 10);

const Envelope = z.object({
  format: z.literal("pm-export"),
  version: z.literal(1),
  kdf: z.object({ salt: z.string().min(1).max(32), params: ExportKdfParams }),
  data: z.string().min(1),
});

const Snapshot = z.object({
  folders: z
    .array(z.object({ id: z.string().min(1).max(100), name: z.string().min(1).max(500) }))
    .max(MAX_BATCH_ITEMS),
  items: z
    .array(z.object({ folderId: z.string().min(1).max(100).nullable(), payload: ItemPayload }))
    .max(MAX_BATCH_ITEMS),
});

export function sealPmExport(snapshot: ExportSnapshot, password: string): string {
  const salt = randomBytes(SALT_BYTES);
  const key = deriveMasterKey(password, salt, DEFAULT_KDF_PARAMS);
  try {
    const body = JSON.stringify({ folders: snapshot.folders, items: snapshot.items });
    const bodyBytes = utf8Encode(body);
    const data = encryptBlob(key, bodyBytes, AAD);
    wipe(bodyBytes);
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

  let key: Uint8Array;
  try {
    key = deriveMasterKey(password, salt, envelope.data.kdf.params);
  } catch (error) {
    if (error instanceof CryptoError) throw new ImportFormatError();
    throw error;
  }
  let plaintext: string;
  try {
    const bytes = decryptBlob(key, envelope.data.data, AAD);
    plaintext = utf8Decode(bytes);
    wipe(bytes);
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
