import { expect, test } from "vitest";
import { loadConfig } from "../src/config";

const key = Buffer.alloc(32, 7).toString("base64");
const valid = {
  DATABASE_URL: "postgres://pm:pm@localhost/pm",
  SERVER_SECRET: key,
  TOTP_ENCRYPTION_KEY: key,
  WEBAUTHN_RP_ID: "vault.example.com",
  WEBAUTHN_ORIGIN: "https://vault.example.com",
};

test("parses a valid environment and applies defaults", () => {
  const config = loadConfig(valid);
  expect(config.serverSecret).toHaveLength(32);
  expect(config.port).toBe(8080);
  expect(config.trustProxy).toBe(false);
  expect(config.webauthn).toEqual({
    rpId: "vault.example.com",
    rpName: "Password Manager",
    origin: "https://vault.example.com",
  });
});

test("names every invalid variable", () => {
  expect(() => loadConfig({ ...valid, SERVER_SECRET: "short", WEBAUTHN_ORIGIN: "nope" })).toThrow(
    /SERVER_SECRET[\s\S]*WEBAUTHN_ORIGIN/,
  );
});
