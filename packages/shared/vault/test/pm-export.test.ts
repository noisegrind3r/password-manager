import { initCrypto } from "@pm/crypto";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ExportPasswordError,
  type ExportSnapshot,
  ImportFormatError,
  openPmExport,
  sealPmExport,
  snapshotToEntries,
} from "../src/index";

const PASSWORD = "export-password-long-enough-1";
const snapshot: ExportSnapshot = {
  folders: [{ id: "f1", name: "Work" }],
  items: [
    {
      folderId: "f1",
      payload: {
        schemaVersion: 1,
        type: "login",
        name: "Mail",
        favorite: true,
        login: { username: "a", password: "p", uris: [{ uri: "https://m.test", match: "host" }] },
        passwordHistory: [{ password: "old", changedAt: "2026-01-01T00:00:00.000Z" }],
      },
    },
    { folderId: null, payload: { schemaVersion: 1, type: "note", name: "N", favorite: false } },
  ],
};

describe("pm-export", () => {
  let sealed = "";
  beforeAll(async () => {
    await initCrypto();
    sealed = sealPmExport(snapshot, PASSWORD);
  });

  test("has the documented envelope and round-trips", () => {
    const envelope = JSON.parse(sealed);
    expect(envelope).toMatchObject({
      format: "pm-export",
      version: 1,
      kdf: { params: { m: 65536, t: 3, p: 1 } },
    });
    expect(typeof envelope.kdf.salt).toBe("string");
    expect(typeof envelope.data).toBe("string");
    expect(sealed).not.toContain("Mail");
    expect(openPmExport(sealed, PASSWORD)).toEqual(snapshot);
  });

  test("a wrong password and tampered data are indistinguishable errors", () => {
    expect(() => openPmExport(sealed, "wrong-password-long-enough")).toThrow(ExportPasswordError);
    const envelope = JSON.parse(sealed);
    const bytes = Buffer.from(envelope.data, "base64");
    bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
    const tampered = JSON.stringify({ ...envelope, data: bytes.toString("base64") });
    expect(() => openPmExport(tampered, PASSWORD)).toThrow(ExportPasswordError);
  });

  test("malformed or truncated data maps to ExportPasswordError, not another error type", () => {
    const envelope = JSON.parse(sealed);
    for (const data of ["!!!not base64!!!", "AAAA", envelope.data.slice(0, 20)]) {
      expect(() => openPmExport(JSON.stringify({ ...envelope, data }), PASSWORD)).toThrow(
        ExportPasswordError,
      );
    }
  });

  test("a damaged salt is a format error", () => {
    const envelope = JSON.parse(sealed);
    for (const salt of ["!!!", "AAAA"]) {
      const text = JSON.stringify({ ...envelope, kdf: { ...envelope.kdf, salt } });
      expect(() => openPmExport(text, PASSWORD)).toThrow(ImportFormatError);
    }
  });

  test("format and version are part of the envelope check", () => {
    const envelope = JSON.parse(sealed);
    expect(() => openPmExport(JSON.stringify({ ...envelope, version: 2 }), PASSWORD)).toThrow(
      ImportFormatError,
    );
    expect(() => openPmExport(JSON.stringify({ ...envelope, format: "other" }), PASSWORD)).toThrow(
      ImportFormatError,
    );
  });

  test("rejects KDF parameters outside the allowed range before running Argon2", () => {
    const envelope = JSON.parse(sealed);
    const huge = { ...envelope, kdf: { ...envelope.kdf, params: { m: 4_194_304, t: 3, p: 1 } } };
    const weak = { ...envelope, kdf: { ...envelope.kdf, params: { m: 1024, t: 1, p: 1 } } };
    const started = Date.now();
    expect(() => openPmExport(JSON.stringify(huge), PASSWORD)).toThrow(ImportFormatError);
    expect(() => openPmExport(JSON.stringify(weak), PASSWORD)).toThrow(ImportFormatError);
    expect(Date.now() - started).toBeLessThan(200);
  });

  test("rejects KDF parameters above the export ceiling without running Argon2", () => {
    const envelope = JSON.parse(sealed);
    const started = Date.now();
    for (const params of [
      { m: 262_145, t: 3, p: 1 },
      { m: 65536, t: 11, p: 1 },
    ]) {
      const text = JSON.stringify({ ...envelope, kdf: { ...envelope.kdf, params } });
      expect(() => openPmExport(text, PASSWORD)).toThrow(ImportFormatError);
    }
    expect(Date.now() - started).toBeLessThan(200);
  });

  test("sealing twice gives a different salt and data", () => {
    const a = JSON.parse(sealed);
    const b = JSON.parse(sealPmExport(snapshot, PASSWORD));
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.data).not.toBe(b.data);
  });

  test("an altered in-bounds kdf.params gives ExportPasswordError", () => {
    const envelope = JSON.parse(sealed);
    const text = JSON.stringify({
      ...envelope,
      kdf: { ...envelope.kdf, params: { m: 65536, t: 4, p: 1 } },
    });
    expect(() => openPmExport(text, PASSWORD)).toThrow(ExportPasswordError);
  });

  test("rejects non-JSON and a payload that breaks the item schema", () => {
    expect(() => openPmExport("not json", PASSWORD)).toThrow(ImportFormatError);
    const bad: ExportSnapshot = {
      folders: [],
      items: [
        { folderId: null, payload: { schemaVersion: 1, type: "note", name: "", favorite: false } },
      ],
    };
    expect(() => openPmExport(sealPmExport(bad, PASSWORD), PASSWORD)).toThrow(ImportFormatError);
  });

  test("snapshotToEntries resolves folder names and numbers items from 1", () => {
    expect(snapshotToEntries(snapshot).map((e) => [e.line, e.folderName, e.payload.name])).toEqual([
      [1, "Work", "Mail"],
      [2, null, "N"],
    ]);
  });
});
