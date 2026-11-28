export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("ru", { dateStyle: "medium", timeStyle: "short" });
}
