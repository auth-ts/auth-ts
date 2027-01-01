import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto"
import type { PasskeyAlgorithm } from "../../src/index"

const hashes: Record<PasskeyAlgorithm, string | null> = {
  "ML-DSA-65": null,
  "ML-DSA-44": null,
  "ML-DSA-87": null,
  ES384: "sha384",
  RS256: "sha256",
  ES256: "sha256"
}

export const passkeyAlgorithms = Object.keys(hashes) as PasskeyAlgorithm[]

interface PasskeyKey {
  privateKey: KeyObject
  cosePublicKey: Uint8Array
}

export interface PasskeyOptions {
  algorithm?: PasskeyAlgorithm
  origin?: string
  /** From another passkey, for one that has the same key under another credential ID. */
  key?: PasskeyKey
}

interface AuthenticatorDataOptions {
  relyingPartyId?: string
  flags?: number
  extensions?: Uint8Array
  /** 0 by default, as from an authenticator that doesn't count. */
  signCount?: number
}

export interface CredentialOptions extends AuthenticatorDataOptions {
  clientData?: Record<string, unknown>
  /** What the page gives the browser as the ID of the user. It's returned with every signature. */
  userHandle?: string
}

export interface SignatureOptions extends AuthenticatorDataOptions {
  clientData?: Record<string, unknown>
}

export interface PasskeyCredential {
  webauthnAuthenticatorData: string
  webauthnClientDataJSON: string
}

export interface PasskeySignature {
  webauthnCredentialId: string
  webauthnAuthenticatorData: string
  webauthnClientDataJSON: string
  webauthnSignature: string
  webauthnUserHandle: string
}

export interface TestPasskey {
  credentialId: string
  key: PasskeyKey
  createCredential(challenge?: Uint8Array | string, options?: CredentialOptions): PasskeyCredential
  sign(challenge: Uint8Array | string, options?: SignatureOptions): PasskeySignature
}

const userPresent = 0x01
const userVerified = 0x04
const attestedCredentialData = 0x40
const extensionData = 0x80

function encodeBase64(value: Uint8Array): string {
  return Buffer.from(value).toString("base64")
}

// In CBOR, as RFC 9052, RFC 8230 and RFC 9964 say. Written again here instead of reading src, so that both
// would have to be wrong in the same way.
function createKey(algorithm: PasskeyAlgorithm): PasskeyKey {
  const hex = (value: string) => Buffer.from(value, "hex")
  const decode = (value: string | undefined) => Buffer.from(value!, "base64url")

  if (algorithm === "ES256" || algorithm === "ES384") {
    const [namedCurve, start, length] =
      algorithm === "ES256"
        ? ["P-256", "a50102032620", "5820"]
        : ["P-384", "a5010203382220", "5830"]

    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: namedCurve! })
    const { x, y } = publicKey.export({ format: "jwk" })
    const curve = algorithm === "ES256" ? "01" : "02"

    return {
      privateKey,
      cosePublicKey: Buffer.concat([
        hex(`${start}${curve}21${length}`),
        decode(x),
        hex(`22${length}`),
        decode(y)
      ])
    }
  }

  if (algorithm === "RS256") {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
    const { n } = publicKey.export({ format: "jwk" })

    return {
      privateKey,
      cosePublicKey: Buffer.concat([hex("a401030339010020590100"), decode(n), hex("2143010001")])
    }
  }

  const [type, id, size] = (
    {
      "ML-DSA-44": ["ml-dsa-44", "2f", 1312],
      "ML-DSA-65": ["ml-dsa-65", "30", 1952],
      "ML-DSA-87": ["ml-dsa-87", "31", 2592]
    } as const
  )[algorithm]

  const { privateKey, publicKey } = generateKeyPairSync(type as "ml-dsa-44")
  const spki = publicKey.export({ format: "der", type: "spki" })

  return {
    privateKey,
    cosePublicKey: Buffer.concat([
      hex(`a301070338${id}2059${size.toString(16).padStart(4, "0")}`),
      spki.subarray(-size)
    ])
  }
}

export function createPasskey({
  algorithm = "ES256",
  origin = "https://example.com",
  key = createKey(algorithm)
}: PasskeyOptions = {}): TestPasskey {
  const { privateKey, cosePublicKey } = key
  const credentialId = randomBytes(16)
  let userHandle = ""

  function createAuthenticatorData(
    defaultFlags: number,
    credential: Uint8Array,
    options: AuthenticatorDataOptions
  ): Buffer {
    const { relyingPartyId = new URL(origin).hostname, extensions = new Uint8Array() } = options
    const flags = (options.flags ?? defaultFlags) | (extensions.length > 0 ? extensionData : 0)

    const signCount = Buffer.alloc(4)
    signCount.writeUInt32BE(options.signCount ?? 0)

    return Buffer.concat([
      createHash("sha256").update(relyingPartyId).digest(),
      Buffer.from([flags]),
      signCount,
      credential,
      extensions
    ])
  }

  return {
    credentialId: encodeBase64(credentialId),
    key,
    createCredential(challenge = new Uint8Array(32), options = {}) {
      userHandle = options.userHandle ?? ""

      const challengeBytes =
        typeof challenge === "string" ? Buffer.from(challenge, "base64") : Buffer.from(challenge)

      const credential = Buffer.concat([
        Buffer.alloc(16),
        Buffer.from([0, credentialId.length]),
        credentialId,
        cosePublicKey
      ])

      const authenticatorData = createAuthenticatorData(
        userPresent | userVerified | attestedCredentialData,
        credential,
        options
      )

      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: "webauthn.create",
          challenge: challengeBytes.toString("base64url"),
          origin,
          crossOrigin: false,
          ...options.clientData
        })
      )

      return {
        webauthnAuthenticatorData: encodeBase64(authenticatorData),
        webauthnClientDataJSON: encodeBase64(clientDataJSON)
      }
    },
    sign(challenge, options = {}) {
      const challengeBytes =
        typeof challenge === "string" ? Buffer.from(challenge, "base64") : Buffer.from(challenge)

      const authenticatorData = createAuthenticatorData(
        userPresent | userVerified,
        new Uint8Array(),
        options
      )

      const clientDataJSON = Buffer.from(
        JSON.stringify({
          type: "webauthn.get",
          challenge: challengeBytes.toString("base64url"),
          origin,
          crossOrigin: false,
          ...options.clientData
        })
      )

      const message = Buffer.concat([
        authenticatorData,
        createHash("sha256").update(clientDataJSON).digest()
      ])

      const signature = sign(hashes[algorithm], message, privateKey)

      return {
        webauthnCredentialId: encodeBase64(credentialId),
        webauthnAuthenticatorData: encodeBase64(authenticatorData),
        webauthnClientDataJSON: encodeBase64(clientDataJSON),
        webauthnSignature: encodeBase64(signature),
        webauthnUserHandle: encodeBase64(Buffer.from(userHandle))
      }
    }
  }
}
