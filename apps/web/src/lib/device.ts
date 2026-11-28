import type { Device } from "@pm/client";

function browserName(agent: string): string {
  if (/Edg\//.test(agent)) return "Edge";
  if (/OPR\/|Opera/.test(agent)) return "Opera";
  if (/Firefox\//.test(agent)) return "Firefox";
  if (/Chrome\/|Chromium\//.test(agent)) return "Chrome";
  if (/Safari\//.test(agent)) return "Safari";
  return "Browser";
}

export function webDevice(): Device {
  return { name: browserName(navigator.userAgent).slice(0, 100), type: "web" };
}
