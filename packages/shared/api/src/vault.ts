import { z } from "zod";
import { base64Blob, Id, type KdfParams, KeyBlob, type UserSettings } from "./common";

export const ItemType = z.enum(["login", "note"]);
export type ItemType = z.infer<typeof ItemType>;
export const MAX_ITEM_DATA_BYTES = 64 * 1024;
export const MAX_BATCH_ITEMS = 5000;

const itemFields = {
  type: ItemType,
  folderId: Id.nullable(),
  encryptedItemKey: KeyBlob,
  encryptedData: base64Blob(MAX_ITEM_DATA_BYTES),
};

export const CreateItemRequest = z.object({ id: Id, ...itemFields });
export type CreateItemRequest = z.input<typeof CreateItemRequest>;
export const UpdateItemRequest = z.object(itemFields);
export type UpdateItemRequest = z.input<typeof UpdateItemRequest>;
export const BatchCreateItemsRequest = z.object({
  items: z.array(CreateItemRequest).min(1).max(MAX_BATCH_ITEMS),
});

export const BatchCreateItemsQuery = z.object({ import: z.stringbool().optional() });

export const CreateFolderRequest = z.object({ id: Id, encryptedName: base64Blob(4096) });
export const UpdateFolderRequest = z.object({ encryptedName: base64Blob(4096) });

export const SyncQuery = z.object({
  since: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});
export const DeleteItemQuery = z.object({
  permanent: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
});
/** The If-Match header carries the revision the client last saw. */
export const IfMatch = z
  .string({ error: "If-Match header with the current revision is required" })
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().max(Number.MAX_SAFE_INTEGER));

export type ItemRecord = {
  id: string;
  type: ItemType;
  folderId: string | null;
  encryptedItemKey: string;
  encryptedData: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type FolderRecord = {
  id: string;
  encryptedName: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type SyncAccount = {
  kdfSalt: string;
  kdfParams: KdfParams;
  protectedUserKey: string;
  encryptedPrivateKey: string;
  publicKey: string;
  settings: UserSettings;
};

export type SyncResponse = {
  revision: number;
  /** True when the client must replace its cache instead of applying a delta. */
  full: boolean;
  items: ItemRecord[];
  folders: FolderRecord[];
  account: SyncAccount;
};

export type BatchCreateItemsResponse = { items: ItemRecord[] };
