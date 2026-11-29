import { useEffect, useState } from "react";
import type { InlineContext } from "../background/controller";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import { send } from "../shared/send";

type Codes = Extract<InlineContext, { codes: unknown }>["codes"];

const secondsLeft = (codes: Codes) => Math.min(...codes.map((c) => c.secondsRemaining), 30);

export function OtpList({
  nonce,
  codes,
  guard,
  onExpire,
}: {
  nonce: string;
  codes: Codes;
  guard: () => boolean;
  onExpire: () => void;
}) {
  const [left, setLeft] = useState(() => secondsLeft(codes));
  const [error, setError] = useState<string | null>(null);

  // a fresh list restarts the countdown
  useEffect(() => setLeft(secondsLeft(codes)), [codes]);

  // count down locally; when it runs out, ask the worker for new codes
  useEffect(() => {
    if (left <= 0) {
      onExpire();
      return;
    }
    const timer = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [left, onExpire]);

  async function pick(id: string) {
    if (!guard()) return;
    const reply = await send<{ ok: true }>({ type: "inlineOtp", nonce, id });
    if (!reply.ok) setError(errorMessage(reply.error));
  }

  if (codes.length === 0) return <p className="p-3 text-muted text-sm">{t("inline.none")}</p>;

  return (
    <div>
      <ul>
        {codes.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => void pick(row.id)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent"
            >
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-sm">{row.name}</span>
                {row.username ? (
                  <span className="truncate text-muted text-xs">{row.username}</span>
                ) : null}
              </span>
              <span className="font-mono text-lg tracking-wider">{row.code}</span>
              <span className="w-6 text-right text-muted text-xs">{Math.max(left, 0)}</span>
            </button>
          </li>
        ))}
      </ul>
      {error ? <p className="px-3 pb-2 text-danger text-xs">{error}</p> : null}
    </div>
  );
}
