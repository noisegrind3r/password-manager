import { initCrypto } from "@pm/crypto";
import type { Failure } from "../shared/messages";
import { type ControllerPorts, ExtensionController } from "./controller";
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

const ports: ControllerPorts = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  activeTab,
  copy: async () => {
    throw new Error("clipboard is not available yet"); // Task 5: offscreen clipboard
  },
  fill: async () => ({ ok: false, error: "not_fillable" }), // Task 5
  onUnlockedChange: createSchedule(chrome),
  openTab: async (url) => {
    await chrome.tabs.create({ url });
  },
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
const ready = boot();
ready.catch(() => {});

// Listeners are registered synchronously at top level so Chrome can wake the worker for them.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  ready
    .then((controller) => route(message, sender, controller))
    .catch((): Failure => ({ ok: false, error: "unknown" }))
    .then(sendResponse);
  return true;
});

chrome.idle.onStateChanged.addListener((state) => {
  if (state === "idle" || state === "locked") {
    ready.then((controller) => controller.lock()).catch(() => {});
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "sync") ready.then((controller) => controller.sync()).catch(() => {});
});
