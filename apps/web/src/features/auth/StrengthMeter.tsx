import { passwordStrength } from "@pm/vault";
import { useEffect, useRef, useState } from "react";
import { type MessageKey, t } from "../../i18n/t";
import { createInputGeneration } from "../../lib/input-generation";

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
  const [state, setState] = useState<{ generation: number; score: number } | null>(null);
  // bumps on the render where the inputs change, so a score from earlier inputs is never "current"
  const generations = useRef<ReturnType<typeof createInputGeneration> | null>(null);
  generations.current ??= createInputGeneration();
  const inputsKey = userInputs.join(String.fromCharCode(0));
  const generation = generations.current.at(password, inputsKey);
  const latest = useRef(generation);
  latest.current = generation;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `generation` tracks password and inputs
  useEffect(() => {
    if (!password) return;
    const mine = generation;
    const timer = setTimeout(() => {
      passwordStrength(password, userInputs).then(
        (score) => {
          if (mine === latest.current) setState({ generation: mine, score });
        },
        () => {},
      );
    }, delay);
    return () => clearTimeout(timer);
  }, [generation, delay]);
  const score = password && state?.generation === generation ? state.score : null;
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
