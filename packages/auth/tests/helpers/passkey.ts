import { createHash, generateKeyPairSync, type KeyObject, randomBytes, sign } from "node:crypto"

export type PasskeyAlgorithm = "ES256" | "EdDSA" | "RS256"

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

function createKey(algorithm: PasskeyAlgorithm): PasskeyKey {
  const decode = (value: string | undefined) => Buffer.from(value!, "base64url")

  if (algorithm === "ES256") {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
    const { x, y } = publicKey.export({ format: "jwk" })

    const cosePublicKey = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      decode(x),
      Buffer.from("225820", "hex"),
      decode(y)
    ])

    return { privateKey, cosePublicKey }
  }

  if (algorithm === "EdDSA") {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519")
    const { x } = publicKey.export({ format: "jwk" })
    const cosePublicKey = Buffer.concat([Buffer.from("a4010103272006215820", "hex"), decode(x)])
    return { privateKey, cosePublicKey }
  }

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const { n } = publicKey.export({ format: "jwk" })

  const cosePublicKey = Buffer.concat([
    Buffer.from("a401030339010020590100", "hex"),
    decode(n),
    Buffer.from("2143010001", "hex")
  ])

  return { privateKey, cosePublicKey }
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

      const signature = sign(algorithm === "EdDSA" ? null : "sha256", message, privateKey)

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
