import { MAX_ITEM_DATA_BYTES } from "@pm/api";
import {
  AAD,
  CryptoError,
  decryptBlob,
  encryptBlob,
  generateKey,
  utf8Decode,
  utf8Encode,
} from "@pm/crypto";
import { ItemPayload, type ItemType } from "./payload";

/** The part of a server item record needed to decrypt it. */
export type EncryptedItem = {
  id: string;
  type: ItemType;
  encryptedItemKey: string;
  encryptedData: string;
};

export function sealItem(
  userKey: Uint8Array,
  userId: string,
  itemId: string,
  payload: ItemPayload,
): EncryptedItem {
  const parsed = ItemPayload.parse(payload);
  const itemKey = generateKey();
  const encryptedData = encryptBlob(
    itemKey,
    utf8Encode(JSON.stringify(parsed)),
    AAD.itemData(userId, itemId),
  );
  // Same bound as the server's `base64Blob(MAX_ITEM_DATA_BYTES)`, so a sealed item is never rejected.
  if (encryptedData.length > Math.ceil(MAX_ITEM_DATA_BYTES / 3) * 4) {
    throw new Error(`item is too large: encrypted data exceeds ${MAX_ITEM_DATA_BYTES} bytes`);
  }
  return {
    id: itemId,
    type: parsed.type,
    encryptedItemKey: encryptBlob(userKey, itemKey, AAD.itemKey(userId, itemId)),
    encryptedData,
  };
}

export function openItem(userKey: Uint8Array, userId: string, item: EncryptedItem): ItemPayload {
  const itemKey = decryptBlob(userKey, item.encryptedItemKey, AAD.itemKey(userId, item.id));
  const json = utf8Decode(decryptBlob(itemKey, item.encryptedData, AAD.itemData(userId, item.id)));
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new CryptoError("item payload is not valid JSON");
  }
  const parsed = ItemPayload.safeParse(raw);
  if (!parsed.success) throw new CryptoError("item payload does not match the schema");
  if (parsed.data.type !== item.type) {
    throw new CryptoError("item type does not match its metadata");
  }
  return parsed.data;
}

export function sealFolderName(
  userKey: Uint8Array,
  userId: string,
  folderId: string,
  name: string,
): string {
  return encryptBlob(userKey, utf8Encode(name), AAD.folderName(userId, folderId));
}

export function openFolderName(
  userKey: Uint8Array,
  userId: string,
  folderId: string,
  blob: string,
): string {
  return utf8Decode(decryptBlob(userKey, blob, AAD.folderName(userId, folderId)));
}
