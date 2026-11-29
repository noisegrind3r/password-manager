import { createOffscreenHandler, writeClipboard } from "./clipboard";

const handle = createOffscreenHandler({
  runtimeId: chrome.runtime.id,
  write: writeClipboard,
  send: (message) => chrome.runtime.sendMessage(message),
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const reply = handle(message, sender);
  if (!reply) return false;
  reply.then(sendResponse);
  return true;
});
