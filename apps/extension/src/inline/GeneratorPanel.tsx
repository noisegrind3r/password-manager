import { Button, TextField } from "@pm/ui";
import { DEFAULT_PASSWORD_OPTIONS, generatePassword } from "@pm/vault";
import { useMemo, useState } from "react";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import { clamp } from "../shared/clamp";
import { send } from "../shared/send";

export function GeneratorPanel({
  nonce,
  online,
  guard,
}: {
  nonce: string;
  online: boolean;
  guard: () => boolean;
}) {
  const [lengthText, setLengthText] = useState(String(DEFAULT_PASSWORD_OPTIONS.length));
  const [round, setRound] = useState(0);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` forces a fresh value
  const value = useMemo(() => {
    try {
      return generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: Number(lengthText) });
    } catch {
      return ""; // a half-typed length
    }
  }, [lengthText, round]);

  async function use() {
    if (!guard() || !value) return;
    const reply = await send<{ ok: true }>({ type: "inlineUseGenerated", nonce, password: value });
    if (!reply.ok) setError(errorMessage(reply.error));
  }

  return (
    <section className="flex flex-col gap-2 border-border border-b p-3">
      <p className="break-all rounded-md bg-surface-2 p-2 font-mono text-sm">{value}</p>
      <TextField
        label={t("generator.length")}
        type="number"
        min={8}
        max={128}
        value={lengthText}
        onChange={(e) => setLengthText(e.target.value)}
        onBlur={() => setLengthText(String(clamp(Number(lengthText), 8, 128, 20)))}
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setRound((n) => n + 1)}>
          {t("inline.more")}
        </Button>
        <Button size="sm" variant="primary" disabled={!online || !value} onClick={() => void use()}>
          {t("inline.use")}
        </Button>
      </div>
      {online ? null : <p className="text-muted text-xs">{t("inline.offline")}</p>}
      {error ? <p className="text-danger text-xs">{error}</p> : null}
    </section>
  );
}
