import { initCrypto } from "@pm/crypto";
import type { Failure } from "../shared/messages";
import { createClipboard } from "./clipboard";
import { type ControllerPorts, ExtensionController } from "./controller";
import { createFiller } from "./fill";
import { recordForE2E, route } from "./router";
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
  fillOtp: async (itemId, tabId, target) => (await filler()).fillOtp(itemId, tabId, target),
  onUnlockedChange: createSchedule(chrome),
  toContent: (target, message) => {
    recordForE2E(message);
    chrome.tabs
      .sendMessage(target.tabId, message, {
        frameId: target.frameId,
        documentId: target.documentId,
      })
      .catch(() => {});
  },
  toTab: (tabId, message) => {
    recordForE2E(message);
    chrome.tabs.sendMessage(tabId, message).catch(() => {});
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

/** Idle or screen lock; the listener below and the E2E hook `pmIdleLock` share it. */
const idleLock = async (): Promise<void> => (await getReady()).lock();

chrome.idle.onStateChanged.addListener((state) => {
  if (state === "idle" || state === "locked") idleLock().catch(() => {});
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

// Exposed for E2E on the worker's own global; pages cannot reach it. `pmRecord` stays null
// unless a test sets it to an array (see recordForE2E).
const e2e = self as unknown as {
  pmFillActiveTab: () => Promise<void>;
  pmIdleLock: () => Promise<void>;
  pmRecord: string[] | null;
};
e2e.pmFillActiveTab = async () => (await filler()).fillActiveTab();
e2e.pmIdleLock = idleLock;
e2e.pmRecord = null;
