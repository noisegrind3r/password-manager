import sodium from "libsodium-wrappers-sumo";

let ready = false;

/** Loads the libsodium WASM module. Await once before using anything else in this package. */
export async function initCrypto(): Promise<void> {
  await sodium.ready;
  ready = true;
}

export function lib(): typeof sodium {
  if (!ready) throw new Error("@pm/crypto: await initCrypto() before use");
  return sodium;
}
