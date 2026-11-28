const pad = (n: number) => String(n).padStart(2, "0");

export function exportFileName(kind: "encrypted" | "csv" | "json", now: Date): string {
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (kind === "encrypted") return `pm-export-${day}.json`;
  return `pm-export-plain-${day}.${kind}`;
}

/** Saves text as a file; the object URL is revoked right after the click. */
export function downloadText(text: string, fileName: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
