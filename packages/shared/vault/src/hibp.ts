const RANGE_URL = "https://api.pwnedpasswords.com/range/";

/**
 * k-anonymity lookup: only the first 5 hex characters of SHA-1(password) leave the device,
 * and padding hides the real size of the response.
 */
export async function hibpCount(
  password: string,
  fetchFn: typeof fetch = (input, init) => fetch(input, init),
): Promise<number> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password)),
  );
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);
  const response = await fetchFn(`${RANGE_URL}${prefix}`, { headers: { "Add-Padding": "true" } });
  if (!response.ok) throw new Error(`HIBP request failed with status ${response.status}`);
  for (const line of (await response.text()).split("\n")) {
    const [hashSuffix, count] = line.trim().split(":");
    if (hashSuffix === suffix) return Number(count) || 0;
  }
  return 0;
}
