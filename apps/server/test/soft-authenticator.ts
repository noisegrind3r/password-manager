import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto";
import { isoCBOR } from "@simplewebauthn/server/helpers";

type CborInput = Parameters<typeof isoCBOR.encode>[0];
type ChallengeOptions = { challenge: string };

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
const sha256 = (data: Uint8Array | string): Buffer => createHash("sha256").update(data).digest();
const bytes = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, "base64url"));

/**
 * Minimal software FIDO2 authenticator (ES256, "none" attestation) that produces responses
 * a real browser would send, so the server WebAuthn flow can be tested end to end.
 */
export class SoftAuthenticator {
  readonly credentialId: Buffer = randomBytes(16);
  private counter = 0;
  private readonly privateKey: KeyObject;
  private readonly cosePublicKey: Uint8Array;

  constructor(
    private readonly rpId = "localhost",
    private readonly origin = "http://localhost:5173",
  ) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    const coseKey = new Map<number, number | Uint8Array>([
      [1, 2], // kty: EC2
      [3, -7], // alg: ES256
      [-1, 1], // crv: P-256
      [-2, bytes(jwk.x ?? "")],
      [-3, bytes(jwk.y ?? "")],
    ]);
    this.cosePublicKey = isoCBOR.encode(coseKey as CborInput);
  }

  /** Test hook: forces the signature counter, e.g. to simulate a cloned authenticator. */
  setCounter(value: number): void {
    this.counter = value;
  }

  get credentialIdBase64Url(): string {
    return b64url(this.credentialId);
  }

  register(options: ChallengeOptions): Record<string, unknown> {
    const clientData = this.clientData("webauthn.create", options.challenge);
    const attestation = isoCBOR.encode(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.authenticatorData(0x45, true)], // UP | UV | AT
      ]) as CborInput,
    );
    return {
      id: this.credentialIdBase64Url,
      rawId: this.credentialIdBase64Url,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        attestationObject: b64url(attestation),
        transports: ["usb"],
      },
    };
  }

  authenticate(options: ChallengeOptions): Record<string, unknown> {
    this.counter += 1;
    const clientData = this.clientData("webauthn.get", options.challenge);
    const authData = this.authenticatorData(0x05, false); // UP | UV
    const signature = sign(
      "sha256",
      Buffer.concat([authData, sha256(clientData)]),
      this.privateKey,
    );
    return {
      id: this.credentialIdBase64Url,
      rawId: this.credentialIdBase64Url,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
      },
    };
  }

  private clientData(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin }));
  }

  private authenticatorData(flags: number, withCredential: boolean): Uint8Array {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const parts: Uint8Array[] = [sha256(this.rpId), Buffer.from([flags]), counter];
    if (withCredential) {
      const length = Buffer.alloc(2);
      length.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), length, this.credentialId, this.cosePublicKey);
    }
    return new Uint8Array(Buffer.concat(parts));
  }
}
