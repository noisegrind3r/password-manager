import { describe, expect, test } from "vitest";
import { openStorage } from "../src/background/storage";
import { fakeStorageArea } from "./fake-chrome";

describe("openStorage", () => {
  test("restricts session storage to trusted contexts and mirrors local values", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    expect(session.accessLevelCalls).toEqual([{ accessLevel: "TRUSTED_CONTEXTS" }]);
    expect(storage.serverUrl()).toBe("https://pm.example");
    expect(storage.tokens.get()).toBe("t1");
    storage.tokens.set("t2");
    expect(storage.tokens.get()).toBe("t2");
    await storage.flush();
    expect(local.data.token).toBe("t2");
  });

  test("keys live in session storage only; clearAccount keeps the server", async () => {
    const local = fakeStorageArea({ serverUrl: "https://pm.example", token: "t1" });
    const session = fakeStorageArea();
    const storage = await openStorage({ local, session });
    await storage.saveKeys({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(session.data.keys).toEqual({ userKey: "u", publicKey: "p", privateKey: "k" });
    expect(local.data.keys).toBeUndefined();
    await storage.clearKeys();
    expect(await storage.loadKeys()).toBeNull();
    await storage.clearAccount();
    expect(local.data).toEqual({ serverUrl: "https://pm.example" });
  });
});
