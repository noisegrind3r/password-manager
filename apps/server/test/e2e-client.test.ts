import {
  createAccount,
  deriveLoginKeys,
  initCrypto,
  rewrapUserKey,
  unlockAccount,
} from "@pm/crypto";
import {
  type ItemPayload,
  openFolderName,
  openItem,
  sealFolderName,
  sealItem,
  uuidv7,
} from "@pm/vault";
import { beforeAll, expect, test } from "vitest";
import { inviteToken, useTestApp } from "./helpers";

const t = useTestApp();
beforeAll(initCrypto);

const api = (method: "GET" | "POST" | "PUT", url: string, token: string | null, payload?: object) =>
  t.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    payload,
  });

async function loginWithPassword(email: string, password: string) {
  const pre = (await api("POST", "/auth/prelogin", null, { email })).json();
  const keys = deriveLoginKeys(password, pre.kdfSalt, pre.kdfParams);
  const res = await api("POST", "/auth/login", null, {
    email,
    authKey: keys.authKey,
    deviceName: "E2E",
    deviceType: "web",
  });
  return { res, keys };
}

test("a real client registers, stores an item and reads it back after a password change", async () => {
  const email = "client@example.com";
  const password = "correct horse battery staple";
  const { material } = createAccount(password);
  const registered = await api("POST", "/auth/register", null, {
    email,
    ...material,
    inviteToken: await inviteToken(t),
  });
  expect(registered.statusCode).toBe(201);

  const first = await loginWithPassword(email, password);
  expect(first.res.json().status).toBe("ok");
  const { userId, sessionToken, accountKeys } = first.res.json();
  const keys = unlockAccount(first.keys.encKey, accountKeys);

  const folderId = uuidv7();
  await api("POST", "/folders", sessionToken, {
    id: folderId,
    encryptedName: sealFolderName(keys.userKey, userId, folderId, "Servers"),
  });
  const payload: ItemPayload = {
    schemaVersion: 1,
    type: "login",
    name: "pgAdmin prod",
    favorite: false,
    login: {
      username: "admin",
      password: "pa$$w0rd",
      uris: [{ uri: "https://pgadmin-prod.site.com", match: "host" }],
    },
    passwordHistory: [],
  };
  const itemId = uuidv7();
  const created = await api("POST", "/items", sessionToken, {
    ...sealItem(keys.userKey, userId, itemId, payload),
    folderId,
  });
  expect(created.statusCode).toBe(201);

  const snapshot = (await api("GET", "/sync", sessionToken)).json();
  expect(openItem(keys.userKey, userId, snapshot.items[0])).toEqual(payload);
  expect(openFolderName(keys.userKey, userId, folderId, snapshot.folders[0].encryptedName)).toBe(
    "Servers",
  );
  expect(JSON.stringify(snapshot)).not.toContain("pa$$w0rd");

  const newPassword = "an entirely new master password";
  const rewrapped = rewrapUserKey(newPassword, keys.userKey);
  expect((await api("PUT", "/account/password", sessionToken, rewrapped)).statusCode).toBe(204);

  expect((await loginWithPassword(email, password)).res.statusCode).toBe(401);
  const second = await loginWithPassword(email, newPassword);
  expect(second.res.statusCode).toBe(200);
  const keysAfter = unlockAccount(second.keys.encKey, second.res.json().accountKeys);
  const after = (await api("GET", "/sync", second.res.json().sessionToken)).json();
  expect(openItem(keysAfter.userKey, userId, after.items[0])).toEqual(payload);
});
