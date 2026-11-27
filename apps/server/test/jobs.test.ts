import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { sessions } from "../src/db/schema";
import { purgeExpired } from "../src/jobs";
import { DAY, randomBase64, registerAndLogin, useTestApp } from "./helpers";

const t = useTestApp();
const newItem = () => ({
  id: randomUUID(),
  type: "login",
  folderId: null,
  encryptedItemKey: randomBase64(73),
  encryptedData: randomBase64(100),
});

test("purges trash older than 30 days and forces a full sync", async () => {
  const user = await registerAndLogin(t);
  const a = newItem();
  const b = newItem();
  for (const item of [a, b]) {
    await t.app.inject({
      method: "POST",
      url: "/api/v1/items",
      headers: user.headers,
      payload: item,
    });
  }
  await t.app.inject({ method: "DELETE", url: `/api/v1/items/${a.id}`, headers: user.headers });
  const seen = 3;

  t.clock.advance(29 * DAY);
  expect(await purgeExpired(t.db, t.clock.now())).toEqual({ items: 0, folders: 0 });
  t.clock.advance(2 * DAY);
  expect(await purgeExpired(t.db, t.clock.now())).toEqual({ items: 1, folders: 0 });

  const relogin = await t.app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    payload: { email: user.email, authKey: user.authKey, deviceName: "d", deviceType: "web" },
  });
  const headers = { authorization: `Bearer ${relogin.json().sessionToken}` };
  const result = (
    await t.app.inject({ method: "GET", url: `/api/v1/sync?since=${seen}`, headers })
  ).json();
  expect(result.full).toBe(true);
  expect(result.items.map((i: { id: string }) => i.id)).toEqual([b.id]);
});

test("removes expired sessions", async () => {
  await registerAndLogin(t);
  t.clock.advance(91 * DAY);
  await purgeExpired(t.db, t.clock.now());
  expect(await t.db.select().from(sessions)).toHaveLength(0);
});
