import type { VaultItem } from "@pm/client";
import { hibpCount } from "@pm/vault";
import { useCallback, useEffect, useRef, useState } from "react";

export type LeakState = {
  running: boolean;
  done: number;
  total: number;
  failed: boolean;
  leakedIds: string[] | null;
};

const IDLE: LeakState = { running: false, done: 0, total: 0, failed: false, leakedIds: null };

/** Sequential HIBP check of live login passwords. Results stay in memory only; unmount cancels. */
export function useLeakCheck(items: readonly VaultItem[], signature: string) {
  const [state, setState] = useState<LeakState>(IDLE);
  const run = useRef(0);
  const latest = useRef(items);
  latest.current = items;

  // Unmount and any change of vault content (signature) cancel the loop and drop stale results.
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature is the invalidation trigger
  useEffect(() => {
    return () => {
      run.current += 1;
      setState(IDLE);
    };
  }, [signature]);

  const start = useCallback(async () => {
    const byPassword = new Map<string, string[]>();
    for (const item of latest.current) {
      if (item.status !== "ok" || item.deletedAt !== null || item.payload.type !== "login")
        continue;
      const password = item.payload.login.password;
      if (!password) continue;
      byPassword.set(password, [...(byPassword.get(password) ?? []), item.id]);
    }
    run.current += 1;
    const mine = run.current;
    const total = byPassword.size;
    setState({ running: true, done: 0, total, failed: false, leakedIds: null });
    const leaked: string[] = [];
    let done = 0;
    for (const [password, ids] of byPassword) {
      try {
        if ((await hibpCount(password)) > 0) leaked.push(...ids);
      } catch {
        if (run.current === mine) setState({ ...IDLE, failed: true });
        return;
      }
      if (run.current !== mine) return;
      done += 1;
      setState({ running: true, done, total, failed: false, leakedIds: null });
    }
    if (run.current === mine) {
      setState({ running: false, done, total, failed: false, leakedIds: leaked });
    }
  }, []);

  return { state, start };
}
