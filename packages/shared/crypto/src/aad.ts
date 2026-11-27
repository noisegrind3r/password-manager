/** Associated data binds each ciphertext to its owner and slot, so blobs cannot be swapped. */
export const AAD = {
  userKey: "pm:user-key",
  privateKey: "pm:private-key",
  itemKey: (userId: string, itemId: string) => `pm:item-key:${userId}:${itemId}`,
  itemData: (userId: string, itemId: string) => `pm:item-data:${userId}:${itemId}`,
  folderName: (userId: string, folderId: string) => `pm:folder-name:${userId}:${folderId}`,
} as const;
