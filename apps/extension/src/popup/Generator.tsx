import { Button, Checkbox, Switch, TextField } from "@pm/ui";
import {
  DEFAULT_PASSPHRASE_OPTIONS,
  DEFAULT_PASSWORD_OPTIONS,
  generatePassphrase,
  generatePassword,
  type PasswordOptions,
} from "@pm/vault";
import { useMemo, useState } from "react";
import { t } from "../i18n/t";
import { errorMessage } from "./errors";
import type { Notify, Rpc } from "./rpc";

const CLASSES = [
  { key: "lower", label: "generator.lower" },
  { key: "upper", label: "generator.upper" },
  { key: "digits", label: "generator.digits" },
  { key: "symbols", label: "generator.symbols" },
] as const;

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Options live only in component state; nothing here is stored. */
export function Generator({ rpc, notify }: { rpc: Rpc; notify: Notify }) {
  const [options, setOptions] = useState<PasswordOptions>(DEFAULT_PASSWORD_OPTIONS);
  const [passphrase, setPassphrase] = useState(false);
  // the raw text is kept while typing and clamped on blur
  const [lengthText, setLengthText] = useState(String(DEFAULT_PASSWORD_OPTIONS.length));
  const [wordsText, setWordsText] = useState(String(DEFAULT_PASSPHRASE_OPTIONS.words));
  const [round, setRound] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` forces a fresh value
  const value = useMemo(() => {
    try {
      return passphrase
        ? generatePassphrase({ ...DEFAULT_PASSPHRASE_OPTIONS, words: Number(wordsText) })
        : generatePassword({ ...options, length: Number(lengthText) });
    } catch {
      return ""; // a half-typed length or word count
    }
  }, [options, passphrase, wordsText, lengthText, round]);

  const selected = CLASSES.filter(({ key }) => options[key]).length;

  async function copy() {
    if (!value) return;
    const reply = await rpc<{ ok: true }>({ type: "copyText", text: value });
    notify(reply.ok ? t("vault.copied") : errorMessage(reply.error));
  }

  return (
    <section className="flex flex-col gap-3 border-border border-t p-4">
      <p className="break-all rounded-md bg-surface-2 p-2 font-mono text-sm">{value}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setRound((n) => n + 1)}>
          {t("generator.regenerate")}
        </Button>
        <Button size="sm" onClick={() => void copy()} disabled={!value}>
          {t("generator.copy")}
        </Button>
      </div>
      <Switch
        label={t("generator.passphrase")}
        checked={passphrase}
        onCheckedChange={setPassphrase}
      />
      {passphrase ? (
        <TextField
          label={t("generator.words")}
          type="number"
          min={3}
          max={10}
          value={wordsText}
          onChange={(e) => setWordsText(e.target.value)}
          onBlur={() => setWordsText(String(clamp(Number(wordsText), 3, 10, 5)))}
        />
      ) : (
        <>
          <TextField
            label={t("generator.length")}
            type="number"
            min={8}
            max={128}
            value={lengthText}
            onChange={(e) => setLengthText(e.target.value)}
            onBlur={() => setLengthText(String(clamp(Number(lengthText), 8, 128, 20)))}
          />
          <div className="grid grid-cols-2 gap-2">
            {CLASSES.map(({ key, label }) => (
              <Checkbox
                key={key}
                label={t(label)}
                checked={options[key]}
                // the last selected class cannot be unchecked: a password needs at least one
                disabled={options[key] && selected === 1}
                onCheckedChange={(checked) => setOptions({ ...options, [key]: checked })}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}
