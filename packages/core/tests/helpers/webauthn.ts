import { base64urlToBytes, bytesToBase64url } from "../../src/shared/base64url"

const encoder = new TextEncoder()

export const RP_ID = "app.example.com"
export const ORIGIN = "https://app.example.com"

const FLAG = { UP: 0x01, UV: 0x04, BE: 0x08, BS: 0x10, AT: 0x40, ED: 0x80 }

/** User present and verified. */
export const VERIFIED = FLAG.UP | FLAG.UV

function concat(...parts: (Uint8Array | number[])[]) {
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
}

function derInteger(bytes: Uint8Array) {
  let start = 0
  while (start < bytes.length - 1 && bytes[start] === 0) start++
  const trimmed = bytes.subarray(start)
  const padded = (trimmed[0] ?? 0) >= 0x80 ? [0, ...trimmed] : [...trimmed]

  return [0x02, padded.length, ...padded]
}

/** WebCrypto's r||s as an authenticator's ASN.1. */
export function derSignature(raw: Uint8Array) {
  const body = [
    ...derInteger(raw.subarray(0, 32)),
    ...derInteger(raw.subarray(32))
  ]

  return Uint8Array.from([0x30, body.length, ...body])
}

/** A COSE ES256 key from its coordinates. */
export const coseEs256 = (x: Uint8Array, y: Uint8Array) =>
  concat(
    [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20],
    x,
    [0x22, 0x58, 0x20],
    y
  )

/** `credProtect`, as authenticator extension data. */
export const credProtect = (policy: number) =>
  concat([0xa1, 0x6b], encoder.encode("credProtect"), [policy])

interface AuthenticatorDataOptions {
  rpId?: string
  flags?: number
  signCount?: number
  extensions?: Uint8Array
  trailing?: Uint8Array
}

interface AssertionOptions extends AuthenticatorDataOptions {
  origin?: string
  type?: string
  crossOrigin?: boolean
  /** Replaces the client data JSON outright. */
  clientData?: string
  /** Flips a bit of the signature. */
  tamper?: boolean
  /** Sends r||s where ASN.1 is expected. */
  rawSignature?: boolean
}

/** A software authenticator holding one P-256 credential. */
export async function createAuthenticator(
  aaguid: Uint8Array = new Uint8Array(16)
) {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  )
  const point = new Uint8Array(
    await crypto.subtle.exportKey("raw", keys.publicKey)
  )
  const credentialId = crypto.getRandomValues(new Uint8Array(32))
  const cosePublicKey = coseEs256(point.subarray(1, 33), point.subarray(33))

  async function authenticatorData(
    attested: Uint8Array | null,
    options: AuthenticatorDataOptions,
    defaultFlags: number
  ) {
    const flags =
      (options.flags ?? defaultFlags) | (options.extensions ? FLAG.ED : 0)
    const signCount = new Uint8Array(4)
    new DataView(signCount.buffer).setUint32(0, options.signCount ?? 0)

    return concat(
      await sha256(encoder.encode(options.rpId ?? RP_ID)),
      [flags],
      signCount,
      attested ?? [],
      options.extensions ?? [],
      options.trailing ?? []
    )
  }

  return {
    webauthnCredentialId: bytesToBase64url(credentialId),
    cosePublicKey: bytesToBase64url(cosePublicKey),
    webauthnAuthenticatorId: bytesToBase64url(aaguid),

    /** `getAuthenticatorData()` of a `create()`. */
    async registration(
      options: AuthenticatorDataOptions & {
        credentialId?: Uint8Array
        publicKey?: Uint8Array
      } = {}
    ) {
      const id = options.credentialId ?? credentialId
      const attested = concat(
        aaguid,
        [id.length >> 8, id.length & 0xff],
        id,
        options.publicKey ?? cosePublicKey
      )

      return bytesToBase64url(
        await authenticatorData(attested, options, VERIFIED | FLAG.AT)
      )
    },

    /** What `get()` returns for a challenge. */
    async assertion(challenge: string, options: AssertionOptions = {}) {
      const data = await authenticatorData(null, options, VERIFIED)
      const clientDataJSON = encoder.encode(
        options.clientData ??
          JSON.stringify({
            type: options.type ?? "webauthn.get",
            challenge: bytesToBase64url(
              base64urlToBytes(challenge) ?? new Uint8Array()
            ),
            origin: options.origin ?? ORIGIN,
            crossOrigin: options.crossOrigin ?? false
          })
      )
      const raw = new Uint8Array(
        await crypto.subtle.sign(
          { name: "ECDSA", hash: "SHA-256" },
          keys.privateKey,
          concat(data, await sha256(clientDataJSON))
        )
      )
      if (options.tamper) raw[40] = (raw[40] ?? 0) ^ 1

      return {
        webauthnCredentialId: bytesToBase64url(credentialId),
        webauthnAuthenticatorData: bytesToBase64url(data),
        webauthnClientDataJSON: bytesToBase64url(clientDataJSON),
        webauthnSignature: bytesToBase64url(
          options.rawSignature ? raw : derSignature(raw)
        )
      }
    }
  }
}

/** A software authenticator. */
export type Authenticator = Awaited<ReturnType<typeof createAuthenticator>>

export const AUTHENTICATOR_FLAG = FLAG
