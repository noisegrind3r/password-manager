/** Larger files are rejected before they are read: a hostile file must never reach a parser. */
export const MAX_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
