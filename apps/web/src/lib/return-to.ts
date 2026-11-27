const AUTH_PAGES = ["/login", "/register", "/unlock", "/setup-2fa"];

/** Only same-origin paths, never back to an auth page (prevents open redirects and loops). */
export function safeReturnTo(value: string | null | undefined): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return null;
  }
  const path = value.split(/[?#]/)[0] ?? "";
  if (AUTH_PAGES.some((page) => path === page || path.startsWith(`${page}/`))) return null;
  return value;
}
