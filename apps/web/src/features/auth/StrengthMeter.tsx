import { passwordStrength } from "@pm/vault";
import { useEffect, useState } from "react";
import { type MessageKey, t } from "../../i18n/t";

const BAR = ["bg-danger", "bg-danger", "bg-warning", "bg-accent", "bg-accent"] as const;

/** Async, debounced strength score (null until computed for the current password). */
export function useStrength(password: string, userInputs: string[], delay = 200): number | null {
  const [state, setState] = useState<{ password: string; score: number } | null>(null);
  const inputsKey = userInputs.join("\n");
  useEffect(() => {
    if (!password) return;
    let active = true;
    const timer = setTimeout(() => {
      passwordStrength(password, inputsKey ? inputsKey.split("\n") : []).then(
        (score) => {
          if (active) setState({ password, score });
        },
        () => {},
      );
    }, delay);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [password, inputsKey, delay]);
  return password && state?.password === password ? state.score : null;
}

export function StrengthMeter({
  password,
  userInputs,
}: {
  password: string;
  userInputs: string[];
}) {
  const score = useStrength(password, userInputs) ?? 0;
  return (
    <div className="flex flex-col gap-1">
      {/* biome-ignore lint/a11y/useSemanticElements: a styled bar; native meter cannot carry colour steps */}
      <div
        role="meter"
        aria-label={t("strength.label")}
        aria-valuemin={0}
        aria-valuemax={4}
        aria-valuenow={score}
        aria-valuetext={t(`strength.${score}` as MessageKey)}
        className="h-2 overflow-hidden rounded-full bg-border"
      >
        <div className={`h-full ${BAR[score]}`} style={{ width: `${(score / 4) * 100}%` }} />
      </div>
      <p className="text-muted text-xs">{password ? t(`strength.${score}` as MessageKey) : ""}</p>
    </div>
  );
}
