import { base64urlToBytes } from "../shared/base64url"
import { verifyCosePublicKey } from "./cose"

/** No `credProtect` extension was returned. */
export const CREDENTIAL_PROTECTION_POLICY_UNDEFINED = 0
/** `credProtect` 3: user verification is always required. */
export const CREDENTIAL_PROTECTION_POLICY_USER_VERIFICATION_REQUIRED = 3

/** The credential a registration returns. */
export interface WebauthnAttestedCredential {
  aaguid: Uint8Array<ArrayBuffer>
  credentialId: Uint8Array<ArrayBuffer>
  cosePublicKey: Uint8Array<ArrayBuffer>
}

/** Parsed authenticator data. */
export interface WebauthnAuthenticator {
  relyingPartyIdHash: Uint8Array<ArrayBuffer>
  userPresent: boolean
  userVerified: boolean
  backupEligible: boolean
  backedUp: boolean
  signCount: number
  /** Present only on a registration. */
  attestedCredential?: WebauthnAttestedCredential
  /** 0 when undefined, else `credProtect`'s value. */
  credentialProtectionPolicy: number
}

const CRED_PROTECT = [0xa1, 0x6b, ...new TextEncoder().encode("credProtect")]

/** Parses authenticator data, throwing when malformed. */
export function parseAuthenticatorData(
  bytes: Uint8Array<ArrayBuffer>
): WebauthnAuthenticator {
  if (bytes.length < 37) throw new Error("invalid authenticator data")
  const flags = bytes[32] ?? 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

  let attestedCredential: WebauthnAttestedCredential | undefined
  let attestedCredentialDataSize = 0
  if ((flags >> 6) & 1) {
    if (bytes.length < 55) throw new Error("invalid credential id length")
    const credentialIdLength = view.getUint16(53)
    const publicKeyOffset = 55 + credentialIdLength
    if (bytes.length < publicKeyOffset || credentialIdLength > 1023) {
      throw new Error("invalid credential id")
    }
    const publicKeySize = verifyCosePublicKey(bytes.subarray(publicKeyOffset))

    attestedCredential = {
      aaguid: bytes.subarray(37, 53),
      credentialId: bytes.subarray(55, publicKeyOffset),
      cosePublicKey: bytes.subarray(
        publicKeyOffset,
        publicKeyOffset + publicKeySize
      )
    }
    attestedCredentialDataSize = 18 + credentialIdLength + publicKeySize
  }

  let credentialProtectionPolicy = CREDENTIAL_PROTECTION_POLICY_UNDEFINED
  const extensions = bytes.subarray(37 + attestedCredentialDataSize)
  if ((flags >> 7) & 1) {
    const policy = extensions[13] ?? 0
    if (
      extensions.length !== 14 ||
      !CRED_PROTECT.every((byte, index) => extensions[index] === byte) ||
      policy < 1 ||
      policy > 3
    ) {
      throw new Error("invalid or unknown extensions")
    }
    credentialProtectionPolicy = policy
  } else if (extensions.length !== 0) {
    throw new Error("left over bytes")
  }

  return {
    relyingPartyIdHash: bytes.subarray(0, 32),
    userPresent: (flags & 1) === 1,
    userVerified: ((flags >> 2) & 1) === 1,
    backupEligible: ((flags >> 3) & 1) === 1,
    backedUp: ((flags >> 4) & 1) === 1,
    signCount: view.getUint32(33),
    ...(attestedCredential ? { attestedCredential } : {}),
    credentialProtectionPolicy
  }
}

/** Parsed client data. */
export interface WebauthnClient {
  type: "webauthn.get" | "webauthn.create"
  challenge: Uint8Array<ArrayBuffer>
  origin: string
  crossOrigin: boolean
}

/** Parses client data JSON, throwing when malformed. */
export function parseClientDataJSON(
  clientDataJSON: Uint8Array<ArrayBuffer>
): WebauthnClient {
  const parsed: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(clientDataJSON)
  )
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("expected a json object")
  }
  const {
    type,
    challenge,
    origin,
    crossOrigin = false
  } = parsed as Record<string, unknown>
  const decodedChallenge =
    typeof challenge === "string" && /^[A-Za-z0-9_-]*$/.test(challenge)
      ? base64urlToBytes(challenge)
      : null
  if (
    (type !== "webauthn.get" && type !== "webauthn.create") ||
    !decodedChallenge ||
    typeof origin !== "string" ||
    typeof crossOrigin !== "boolean"
  ) {
    throw new Error("invalid client data")
  }

  return { type, challenge: decodedChallenge, origin, crossOrigin }
}
