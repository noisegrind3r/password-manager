import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Builds the unpacked extension once, unless PM_EXT_SKIP_BUILD=1. */
export default function globalSetup(): void {
  if (process.env.PM_EXT_SKIP_BUILD === "1") return;
  execSync("pnpm build", { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: "inherit" });
}
