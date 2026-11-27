import { EFF_WORDLIST } from "./eff-wordlist";
import { randomInt } from "./random";

const LOWER = "abcdefghijklmnopqrstuvwxyz";
const UPPER = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS = "0123456789";
const SYMBOLS = "!@#$%^&*()-_=+[]{};:,.?/";
const AMBIGUOUS = new Set("0O1lI|");

export type PasswordOptions = {
  length: number;
  lower: boolean;
  upper: boolean;
  digits: boolean;
  symbols: boolean;
  avoidAmbiguous: boolean;
};

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: 20,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
  avoidAmbiguous: false,
};

export type PassphraseOptions = {
  words: number;
  separator: string;
  capitalize: boolean;
  includeNumber: boolean;
};

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseOptions = {
  words: 5,
  separator: "-",
  capitalize: false,
  includeNumber: false,
};

const pick = (set: string): string => set.charAt(randomInt(set.length));

/** Every selected class appears at least once; positions are shuffled with Fisher–Yates. */
export function generatePassword(options: PasswordOptions = DEFAULT_PASSWORD_OPTIONS): string {
  if (!Number.isInteger(options.length) || options.length < 8 || options.length > 128) {
    throw new RangeError("password length must be 8..128");
  }
  const strip = (set: string) =>
    options.avoidAmbiguous ? [...set].filter((c) => !AMBIGUOUS.has(c)).join("") : set;
  const classes = [
    options.lower ? strip(LOWER) : "",
    options.upper ? strip(UPPER) : "",
    options.digits ? strip(DIGITS) : "",
    options.symbols ? strip(SYMBOLS) : "",
  ].filter((set) => set.length > 0);
  if (classes.length === 0) throw new RangeError("select at least one character class");
  const all = classes.join("");
  const chars = classes.map(pick);
  while (chars.length < options.length) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = chars[i] ?? "";
    chars[i] = chars[j] ?? "";
    chars[j] = tmp;
  }
  return chars.join("");
}

export function generatePassphrase(
  options: PassphraseOptions = DEFAULT_PASSPHRASE_OPTIONS,
): string {
  if (!Number.isInteger(options.words) || options.words < 3 || options.words > 10) {
    throw new RangeError("passphrase must have 3..10 words");
  }
  const words = Array.from({ length: options.words }, () => {
    const word = EFF_WORDLIST[randomInt(EFF_WORDLIST.length)] ?? "";
    return options.capitalize ? word.charAt(0).toUpperCase() + word.slice(1) : word;
  });
  if (options.includeNumber) {
    const index = randomInt(words.length);
    words[index] = `${words[index] ?? ""}${randomInt(10)}`;
  }
  return words.join(options.separator);
}
