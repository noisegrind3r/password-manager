import { passwordStrength } from "@pm/vault";
import { useEffect, useState } from "react";
import { type MessageKey, t } from "../../i18n/t";
import { strengthKey } from "../../lib/latest";

const BAR = ["bg-danger", "bg-danger", "bg-warning", "bg-accent", "bg-accent"] as const;

/**
 * Async, debounced strength. `score` is for the current password and inputs only (null while
 * pending: gate on it); `shown` keeps the last known score so a meter does not flicker.
 */
export function useStrength(
  password: string,
  userInputs: string[],
  delay = 200,
): { score: number | null; shown: number } {
  const [state, setState] = useState<{ key: string; score: number } | null>(null);
  const key = strengthKey(password, userInputs);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for password + userInputs
  useEffect(() => {
    if (!password) return;
    let active = true;
    const timer = setTimeout(() => {
      passwordStrength(password, userInputs).then(
        (score) => {
          if (active) setState({ key, score });
        },
        () => {},
      );
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [key, delay]);
  const score = password && state?.key === key ? state.score : null;
  return { score, shown: score ?? state?.score ?? 0 };
}

export function StrengthMeter({ score, hasPassword }: { score: number; hasPassword: boolean }) {
  const label = t(`strength.${score}` as MessageKey);
  return (
    <div className="flex flex-col gap-1">
      {/* biome-ignore lint/a11y/useSemanticElements: a styled bar; native meter cannot carry colour steps */}
      <div
        role="meter"
        aria-label={t("strength.label")}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={hasPassword ? score : 0}
        aria-valuetext={hasPassword ? label : undefined}
        className="h-2 overflow-hidden rounded-full bg-border"
      >
        <div
          className={`h-full ${BAR[score]}`}
          style={{ width: hasPassword ? `${(score / 4) * 100}%` : "0%" }}
        />
      </div>
      <p className="text-muted text-xs">{hasPassword ? label : ""}</p>
    </div>
  );
}
