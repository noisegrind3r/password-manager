import { Button, Checkbox, Popover, PopoverContent, PopoverTrigger, TextField } from "@pm/ui";
import {
  DEFAULT_PASSPHRASE_OPTIONS,
  DEFAULT_PASSWORD_OPTIONS,
  generatePassphrase,
  generatePassword,
} from "@pm/vault";
import { useMemo, useState } from "react";
import { t } from "../../i18n/t";

type Mode = "password" | "passphrase";

const clamp = (text: string, min: number, max: number, fallback: number): number => {
  const value = Number.parseInt(text, 10);
  return Number.isNaN(value) ? fallback : Math.min(max, Math.max(min, value));
};

function Panel({ onUse }: { onUse: (value: string) => void }) {
  const [mode, setMode] = useState<Mode>("password");
  const [password, setPassword] = useState(DEFAULT_PASSWORD_OPTIONS);
  const [lengthText, setLengthText] = useState(String(DEFAULT_PASSWORD_OPTIONS.length));
  const [passphrase, setPassphrase] = useState(DEFAULT_PASSPHRASE_OPTIONS);
  const [wordsText, setWordsText] = useState(String(DEFAULT_PASSPHRASE_OPTIONS.words));
  const [nonce, setNonce] = useState(0);

  const length = clamp(lengthText, 8, 128, DEFAULT_PASSWORD_OPTIONS.length);
  const words = clamp(wordsText, 3, 10, DEFAULT_PASSPHRASE_OPTIONS.words);
  const hasClass = password.lower || password.upper || password.digits || password.symbols;

  // biome-ignore lint/correctness/useExhaustiveDependencies: nonce re-rolls the preview
  const preview = useMemo(() => {
    if (mode === "passphrase") return generatePassphrase({ ...passphrase, words });
    return hasClass ? generatePassword({ ...password, length }) : "";
  }, [mode, password, passphrase, length, words, hasClass, nonce]);

  const flag =
    (key: "lower" | "upper" | "digits" | "symbols" | "avoidAmbiguous") => (checked: boolean) =>
      setPassword((current) => ({ ...current, [key]: checked }));

  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" aria-label={t("generator.mode")} className="flex gap-4">
        {(["password", "passphrase"] as const).map((value) => (
          <label key={value} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="generator-mode"
              checked={mode === value}
              onChange={() => setMode(value)}
            />
            {t(value === "password" ? "generator.password" : "generator.passphrase")}
          </label>
        ))}
      </div>
      {mode === "password" ? (
        <>
          <TextField
            label={t("generator.length")}
            type="number"
            min={8}
            max={128}
            value={lengthText}
            onChange={(event) => setLengthText(event.target.value)}
            onBlur={() => setLengthText(String(length))}
          />
          <Checkbox
            label={t("generator.lower")}
            checked={password.lower}
            onCheckedChange={flag("lower")}
          />
          <Checkbox
            label={t("generator.upper")}
            checked={password.upper}
            onCheckedChange={flag("upper")}
          />
          <Checkbox
            label={t("generator.digits")}
            checked={password.digits}
            onCheckedChange={flag("digits")}
          />
          <Checkbox
            label={t("generator.symbols")}
            checked={password.symbols}
            onCheckedChange={flag("symbols")}
          />
          <Checkbox
            label={t("generator.noAmbiguous")}
            checked={password.avoidAmbiguous}
            onCheckedChange={flag("avoidAmbiguous")}
          />
        </>
      ) : (
        <>
          <TextField
            label={t("generator.words")}
            type="number"
            min={3}
            max={10}
            value={wordsText}
            onChange={(event) => setWordsText(event.target.value)}
            onBlur={() => setWordsText(String(words))}
          />
          <TextField
            label={t("generator.separator")}
            maxLength={5}
            value={passphrase.separator}
            onChange={(event) => setPassphrase({ ...passphrase, separator: event.target.value })}
          />
          <Checkbox
            label={t("generator.capitalize")}
            checked={passphrase.capitalize}
            onCheckedChange={(capitalize) => setPassphrase({ ...passphrase, capitalize })}
          />
          <Checkbox
            label={t("generator.number")}
            checked={passphrase.includeNumber}
            onCheckedChange={(includeNumber) => setPassphrase({ ...passphrase, includeNumber })}
          />
        </>
      )}
      <div>
        <div className="text-muted text-xs">{t("generator.preview")}</div>
        <output className="block break-all font-mono text-sm">{preview}</output>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setNonce((n) => n + 1)}>
          {t("generator.refresh")}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={preview === ""}
          onClick={() => onUse(preview)}
        >
          {t("generator.use")}
        </Button>
      </div>
    </div>
  );
}

/** Non-modal popover; never rendered inside a Dialog. */
export function GeneratorPopover({ onUse }: { onUse: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm">{t("editor.generate")}</Button>
      </PopoverTrigger>
      <PopoverContent className="w-80">
        <Panel
          onUse={(value) => {
            onUse(value);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
