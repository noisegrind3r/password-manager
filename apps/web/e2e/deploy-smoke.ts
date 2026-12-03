// Used by deploy/test/roundtrip.sh, not by Playwright: seeds a real encrypted record through the
// deployed stack, and after the database was destroyed and restored, decrypts it again.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { AuthService, createApiClient, memoryTokenStore, VaultStore } from "@pm/client";
import { initCrypto } from "@pm/crypto";
import type { ItemPayload } from "@pm/vault";

type Saved = { email: string; password: string; itemId: string; payload: ItemPayload };
const DEVICE = { name: "deploy-smoke", type: "web" } as const;

function connect(url: string) {
  const tokens = memoryTokenStore();
  const api = createApiClient({ baseUrl: `${url}/api/v1`, tokenStore: tokens });
  const auth = new AuthService(api, tokens);
  const store = new VaultStore({ api, auth, tokens, syncIntervalMs: 0, autoLock: false });
  return { auth, store };
}

async function signIn(store: VaultStore, email: string, password: string) {
  const result = await store.signIn(email, password, DEVICE);
  if (result.status !== "ok") throw new Error(`sign-in did not finish: ${result.status}`);
  const snapshot = store.getSnapshot();
  if (snapshot.state !== "unlocked") throw new Error(`expected unlocked, got ${snapshot.state}`);
  return snapshot;
}

async function seed(url: string, invite: string, file: string) {
  const email = `smoke-${randomUUID()}@example.test`;
  const password = `Deploy smoke ${randomUUID()}`;
  const { auth, store } = connect(url);
  await auth.register(email, password, invite);
  await signIn(store, email, password);
  const item = await store.createItem({
    schemaVersion: 1,
    type: "login",
    name: "Deploy smoke",
    favorite: false,
    login: {
      username: "smoke",
      password: randomUUID(),
      uris: [{ uri: "https://smoke.example.test", match: "domain" }],
    },
    passwordHistory: [],
  });
  if (item.status !== "ok") throw new Error("the new record cannot be read back");
  const saved: Saved = { email, password, itemId: item.id, payload: item.payload };
  writeFileSync(file, JSON.stringify(saved));
  await store.signOut();
}

async function verify(url: string, file: string) {
  const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
  const { store } = connect(url);
  const snapshot = await signIn(store, saved.email, saved.password);
  const item = snapshot.items.find((i) => i.id === saved.itemId);
  if (item?.status !== "ok") throw new Error("the seeded record is missing or unreadable");
  if (!isDeepStrictEqual(item.payload, saved.payload))
    throw new Error("the restored record differs");
  await store.signOut();
}

await initCrypto();
const [command, url, ...rest] = process.argv.slice(2);
if (command === "seed" && url && rest.length === 2) await seed(url, rest[0] ?? "", rest[1] ?? "");
else if (command === "verify" && url && rest.length === 1) await verify(url, rest[0] ?? "");
else {
  console.error("usage: deploy-smoke.ts seed <url> <invite> <file> | verify <url> <file>");
  process.exit(2);
}
console.log(`deploy-smoke: ${command} ok`);
