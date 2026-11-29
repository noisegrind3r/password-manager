import { initCrypto } from "@pm/crypto";
import type { Failure } from "../shared/messages";
import { createClipboard } from "./clipboard";
import { type ControllerPorts, ExtensionController } from "./controller";
import { createFiller } from "./fill";
import { route } from "./router";
import { createSchedule } from "./schedule";
import { openStorage } from "./storage";

const ownOrigin = chrome.runtime.getURL("");

async function activeTab(tabId?: number): Promise<{ id: number; url: string } | null> {
  const tabs =
    tabId === undefined
      ? await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      : [await chrome.tabs.get(tabId)];
  const tab = tabs.find((t) => t.url !== undefined && !t.url.startsWith(ownOrigin));
  return tab?.id !== undefined && tab.url !== undefined ? { id: tab.id, url: tab.url } : null;
}

const clipboard = createClipboard(chrome);

const ports: ControllerPorts = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  activeTab,
  copy: (text) => clipboard.copy(text),
  clipboardDone: (seq) => clipboard.done(seq),
  fill: async (itemId, tabId, target) => (await filler()).fill(itemId, tabId, target),
  fillGenerated: async (tabId, documentId, origin, password) =>
    (await filler()).fillGenerated(tabId, documentId, origin, password),
  fillOtp: async (itemId, tabId, documentId, origin) =>
    (await filler()).fillOtp(itemId, tabId, documentId, origin),
  onUnlockedChange: createSchedule(chrome),
  toContent: (target, message) => {
    chrome.tabs
      .sendMessage(target.tabId, message, {
        frameId: target.frameId,
        documentId: target.documentId,
      })
      .catch(() => {});
  },
  openPopup: () =>
    chrome.action.openPopup().then(
      () => true,
      () => false,
    ),
};

async function boot(): Promise<ExtensionController> {
  await initCrypto();
  const storage = await openStorage({
    local: chrome.storage.local,
    session: chrome.storage.session,
  });
  return ExtensionController.create(storage, ports);
}

// Started at load and awaited by every handler, so a woken worker answers once it has resumed.
// A failed boot is dropped so the next message or event tries again.
let ready: Promise<ExtensionController> | null = null;
function getReady(): Promise<ExtensionController> {
  if (ready === null) {
    const attempt = boot();
    ready = attempt;
    attempt.catch(() => {
      if (ready === attempt) ready = null;
    });
  }
  return ready;
}
getReady().catch(() => {});

async function filler() {
  const controller = await getReady();
  return createFiller({
    chrome,
    controller,
    copy: ports.copy,
    now: ports.now,
    preferredUsername: (tabId, url) => controller.preferredUsername(tabId, url),
    onFilled: (tabId, itemId) => controller.onFilled(tabId, itemId),
  });
}

// Listeners are registered synchronously at top level so Chrome can wake the worker for them.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  getReady()
    .then((controller) => route(message, sender, controller))
    .catch((): Failure => ({ ok: false, error: "unknown" }))
    .then(sendResponse);
  return true;
});

chrome.idle.onStateChanged.addListener((state) => {
  if (state === "idle" || state === "locked") {
    getReady()
      .then((controller) => controller.lock())
      .catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync")
    getReady()
      .then((controller) => controller.sync())
      .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  getReady()
    .then((controller) => controller.forgetTab(tabId))
    .catch(() => {});
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "fill-login")
    filler()
      .then((f) => f.fillActiveTab())
      .catch(() => {});
});

// Exposed for E2E on the worker's own global; pages cannot reach it.
(self as unknown as { pmFillActiveTab: () => Promise<void> }).pmFillActiveTab = async () =>
  (await filler()).fillActiveTab();
