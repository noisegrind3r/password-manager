import { z } from "zod";

export const UriMatch = z.enum(["domain", "host", "exact", "never"]);

const base = {
  schemaVersion: z.literal(1),
  name: z.string().min(1).max(500),
  notes: z.string().max(10_000).optional(),
  favorite: z.boolean(),
};

export const LoginPayload = z.object({
  ...base,
  type: z.literal("login"),
  login: z.object({
    username: z.string().max(1000).optional(),
    password: z.string().max(1000).optional(),
    totp: z.string().max(1000).optional(),
    uris: z.array(z.object({ uri: z.string().max(2000), match: UriMatch })).max(50),
  }),
  passwordHistory: z
    .array(z.object({ password: z.string().max(1000), changedAt: z.iso.datetime() }))
    .max(10),
});

export const NotePayload = z.object({ ...base, type: z.literal("note") });

/** The decrypted content of a vault item. New types are added as new union members. */
export const ItemPayload = z.discriminatedUnion("type", [LoginPayload, NotePayload]);
export type ItemPayload = z.infer<typeof ItemPayload>;
export type ItemType = ItemPayload["type"];
