import { parseTotpSecret, totpNow } from "@pm/vault";
import { useEffect, useMemo, useState } from "react";
import { t } from "../../i18n/t";
import { CopyButton } from "./CopyButton";

const RADIUS = 14;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

type Tick = { code: string; secondsRemaining: number };

function groupDigits(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}

export function TotpCode({ secret }: { secret: string }) {
  const params = useMemo(() => {
    try {
      return parseTotpSecret(secret);
    } catch {
      return null;
    }
  }, [secret]);
  const [tick, setTick] = useState<Tick | null>(null);

  useEffect(() => {
    if (!params) return;
    let alive = true;
    const update = async () => {
      try {
        const next = await totpNow(params, Date.now());
        if (alive) setTick(next);
      } catch {
        if (alive) setTick(null);
      }
    };
    void update();
    const timer = setInterval(() => void update(), 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [params]);

  if (!params) return <p className="text-danger text-sm">{t("totp.invalid")}</p>;
  if (!tick) return null;
  const fraction = tick.secondsRemaining / params.period;
  return (
    <div className="flex items-center gap-3">
      <span data-testid="totp-code" className="font-mono text-xl tracking-wider">
        {groupDigits(tick.code)}
      </span>
      <div
        role="progressbar"
        aria-label={t("totp.remaining")}
        aria-valuemin={0}
        aria-valuemax={params.period}
        aria-valuenow={tick.secondsRemaining}
        className="relative size-8"
      >
        <svg viewBox="0 0 32 32" className="size-8 -rotate-90" aria-hidden="true">
          <circle
            cx="16"
            cy="16"
            r={RADIUS}
            fill="none"
            strokeWidth="3"
            className="stroke-border"
          />
          <circle
            cx="16"
            cy="16"
            r={RADIUS}
            fill="none"
            strokeWidth="3"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
            className="stroke-accent"
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-xs">
          {tick.secondsRemaining}
        </span>
      </div>
      <CopyButton label={t("totp.copy")} text={tick.code} />
    </div>
  );
}
