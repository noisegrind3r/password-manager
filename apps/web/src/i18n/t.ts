import { ru } from "./ru";

export type MessageKey = keyof typeof ru;

/** Russian UI strings; `{name}` placeholders are filled from params and left as-is when missing. */
export function t(key: MessageKey, params?: Record<string, string | number>): string {
  return ru[key].replace(/\{(\w+)\}/g, (match, name: string) =>
    params && name in params ? String(params[name]) : match,
  );
}
