import { z } from "zod";

const CopyMessage = z.object({
  target: z.literal("offscreen"),
  type: z.literal("copy"),
  text: z.string(),
  clearAfterMs: z.number().int().positive().max(600_000),
});

let timer: ReturnType<typeof setTimeout> | undefined;

async function write(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // fall back to execCommand below
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.append(area);
  area.select();
  try {
    document.execCommand("copy");
  } finally {
    area.remove();
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const parsed = CopyMessage.safeParse(message);
  if (!parsed.success) return false;
  const { text, clearAfterMs } = parsed.data;
  write(text)
    .then(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        write("")
          .catch(() => {})
          .then(() => chrome.runtime.sendMessage({ type: "offscreenDone" }))
          .catch(() => {});
      }, clearAfterMs);
      sendResponse({ ok: true });
    })
    .catch(() => sendResponse({ ok: false }));
  return true;
});
