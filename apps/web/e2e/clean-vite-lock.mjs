// A hard-killed `vite preview` leaves node_modules/.vite/lock/*.json behind and the next run
// refuses to start. Remove lock files whose process is gone; leave live or unreadable ones.
import { readdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";

const dir = join(process.cwd(), "node_modules", ".vite", "lock");
let names = [];
try {
  names = await readdir(dir);
} catch {
  process.exit(0);
}
for (const name of names.filter((n) => n.endsWith(".json"))) {
  const file = join(dir, name);
  try {
    const { pid } = JSON.parse(await readFile(file, "utf8"));
    if (typeof pid !== "number") continue;
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === "ESRCH") await unlink(file);
    }
  } catch {
    // unreadable lock: leave it
  }
}
