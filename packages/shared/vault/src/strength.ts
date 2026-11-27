import type { ZxcvbnFactory } from "@zxcvbn-ts/core";

export type StrengthScore = 0 | 1 | 2 | 3 | 4;

let factory: Promise<ZxcvbnFactory> | undefined;

/** Dictionaries are large; load them on first use only. */
async function loadFactory(): Promise<ZxcvbnFactory> {
  const [core, common, en] = await Promise.all([
    import("@zxcvbn-ts/core"),
    import("@zxcvbn-ts/language-common"),
    import("@zxcvbn-ts/language-en"),
  ]);
  return new core.ZxcvbnFactory({
    dictionary: { ...common.dictionary, ...en.dictionary },
    graphs: common.adjacencyGraphs,
    translations: en.translations,
  });
}

export async function passwordStrength(
  password: string,
  userInputs: string[] = [],
): Promise<StrengthScore> {
  factory ??= loadFactory();
  const zxcvbn = await factory;
  return zxcvbn.check(password, userInputs).score as StrengthScore;
}
