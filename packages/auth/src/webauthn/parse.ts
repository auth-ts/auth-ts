import { decodeBase64urlIgnorePadding } from "@oslojs/encoding"
import { constantTimeCompare, sha256 } from "../crypto"
import { verifyCOSEPublicKey } from "./cose"

export const credentialProtectionPolicyUndefined = 0
export const credentialProtectionPolicyUserVerificationOptional = 1
export const credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList = 2
export const credentialProtectionPolicyUserVerificationRequired = 3

export interface AttestedCredential {
  aaguid: Uint8Array
  credentialId: Uint8Array
  cosePublicKey: Uint8Array
}

export interface Authenticator {
  relyingPartyIdHash: Uint8Array
  userPresent: boolean
  userVerified: boolean
  backupEligible: boolean
  backedUp: boolean
  signCount: number
  attestedCredentialDefined: boolean
  attestedCredential: AttestedCredential | null
  credentialProtectionPolicy: number
}

export class InvalidOrUnknownCOSEPublicKeyError extends Error {
  constructor(coseParsingError: Error) {
    super(`invalid or unknown cose public key: ${coseParsingError.message}`)
  }
}

export function parseAuthenticatorData(authenticatorDataBytes: Uint8Array): Authenticator {
  if (authenticatorDataBytes.length < 32) {
    throw new Error("invalid relying party id")
  }

  const relyingPartyId = authenticatorDataBytes.slice(0, 32)

  if (authenticatorDataBytes.length < 33) {
    throw new Error("invalid flags")
  }

  const flags = authenticatorDataBytes[32]!
  const userPresent = (flags & 0x01) === 1
  const userVerified = ((flags >> 2) & 0x1) === 1
  const backupEligible = ((flags >> 3) & 0x1) === 1
  const backedUp = ((flags >> 4) & 0x1) === 1
  const attestedCredentialDataIncluded = ((flags >> 6) & 0x1) === 1
  const extensionDataIncluded = ((flags >> 7) & 0x1) === 1

  if (authenticatorDataBytes.length < 37) {
    throw new Error("invalid sign count")
  }

  const signCount = new DataView(
    authenticatorDataBytes.buffer,
    authenticatorDataBytes.byteOffset
  ).getUint32(33)

  let attestedCredentialData: AttestedCredential | null = null
  let attestedCredentialDataSize = 0

  if (attestedCredentialDataIncluded) {
    if (authenticatorDataBytes.length < 53) {
      throw new Error("invalid aaguid")
    }

    const aaguid = authenticatorDataBytes.slice(37, 53)

    if (authenticatorDataBytes.length < 55) {
      throw new Error("invalid credential id length")
    }

    const credentialIdLength = new DataView(
      authenticatorDataBytes.buffer,
      authenticatorDataBytes.byteOffset
    ).getUint16(53)

    if (authenticatorDataBytes.length < 55 + credentialIdLength) {
      throw new Error("invalid credential id")
    }

    if (credentialIdLength > 1023) {
      throw new Error("invalid credential id size")
    }

    const credentialId = authenticatorDataBytes.slice(55, 55 + credentialIdLength)

    let publicKeySize: number

    try {
      publicKeySize = verifyCOSEPublicKey(authenticatorDataBytes.slice(55 + credentialIdLength))
    } catch (error) {
      throw new InvalidOrUnknownCOSEPublicKeyError(error as Error)
    }

    attestedCredentialData = {
      aaguid,
      credentialId,
      cosePublicKey: authenticatorDataBytes.slice(
        55 + credentialIdLength,
        55 + credentialIdLength + publicKeySize
      )
    }

    attestedCredentialDataSize = 18 + credentialIdLength + publicKeySize
  }

  let credentialProtectionPolicy = credentialProtectionPolicyUndefined

  if (extensionDataIncluded) {
    const extensions = authenticatorDataBytes.slice(37 + attestedCredentialDataSize)

    if (extensions.length < 1) {
      throw new Error("invalid extensions cbor map")
    }

    if (extensions[0]! >> 5 !== 5) {
      throw new Error("expected map major type")
    }

    if ((extensions[0]! & 0x1f) >= 24) {
      throw new Error("cbor map too large")
    }

    const mapSize = extensions[0]! & 0x1f

    if (mapSize !== 1) {
      throw new Error("invalid map size")
    }

    if (
      extensions.length < 13 ||
      extensions[1] !== 0x6b ||
      new TextDecoder().decode(extensions.slice(2, 13)) !== "credProtect"
    ) {
      throw new Error("unknown or invalid field")
    }

    if (extensions.length === 14 && extensions[13] === 0x01) {
      credentialProtectionPolicy = credentialProtectionPolicyUserVerificationOptional
    } else if (extensions.length === 14 && extensions[13] === 0x02) {
      credentialProtectionPolicy =
        credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList
    } else if (extensions.length === 14 && extensions[13] === 0x03) {
      credentialProtectionPolicy = credentialProtectionPolicyUserVerificationRequired
    } else {
      throw new Error("invalid or unknown credProtect value")
    }
  } else if (authenticatorDataBytes.length !== 37 + attestedCredentialDataSize) {
    throw new Error("left over bytes")
  }

  return {
    relyingPartyIdHash: relyingPartyId,
    userPresent,
    userVerified,
    backupEligible,
    backedUp,
    signCount,
    attestedCredentialDefined: attestedCredentialDataIncluded,
    attestedCredential: attestedCredentialData,
    credentialProtectionPolicy
  }
}

export function compareRelyingPartyIdAgainstHash(
  authenticator: Authenticator,
  relyingPartyId: string
): boolean {
  const hashed = sha256(new TextEncoder().encode(relyingPartyId))
  return constantTimeCompare(hashed, authenticator.relyingPartyIdHash)
}

export const aaguidSize = 16

export function generateChallenge(): Uint8Array {
  const challenge = new Uint8Array(32)
  crypto.getRandomValues(challenge)
  return challenge
}

export function createAssertionSignatureMessage(
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array
): Uint8Array<ArrayBuffer> {
  const message = new Uint8Array(authenticatorData.length + 32)
  message.set(authenticatorData)
  message.set(sha256(clientDataJSON), authenticatorData.length)
  return message
}

export const clientTypeWebauthnGet = "webauthn.get"
export const clientTypeWebauthnCreate = "webauthn.create"

export interface Client {
  type: string
  challenge: Uint8Array
  origin: string
  crossOrigin: boolean
}

export function parseClientDataJSON(clientDataJSON: Uint8Array): Client {
  let clientDataJSONObject: unknown

  try {
    clientDataJSONObject = JSON.parse(new TextDecoder().decode(clientDataJSON))
  } catch (error) {
    throw new Error(`failed to parse json object: ${String(error)}`)
  }

  if (
    typeof clientDataJSONObject !== "object" ||
    clientDataJSONObject === null ||
    Array.isArray(clientDataJSONObject)
  ) {
    throw new Error("failed to parse json object: not an object")
  }

  const object = clientDataJSONObject as Record<string, unknown>

  const clientType = object.type

  if (typeof clientType !== "string") {
    throw new Error("failed to get 'type' string value")
  }

  if (clientType !== clientTypeWebauthnGet && clientType !== clientTypeWebauthnCreate) {
    throw new Error("invalid client type")
  }

  const encodedChallenge = object.challenge

  if (typeof encodedChallenge !== "string") {
    throw new Error("failed to get 'challenge' string value")
  }

  let challenge: Uint8Array

  try {
    challenge = decodeBase64urlIgnorePadding(encodedChallenge)
  } catch (error) {
    throw new Error(`failed to decode base64url challenge: ${String(error)}`)
  }

  const origin = object.origin

  if (typeof origin !== "string") {
    throw new Error("failed to get 'origin' string value")
  }

  let crossOrigin = false

  if ("crossOrigin" in object) {
    if (typeof object.crossOrigin !== "boolean") {
      throw new Error("failed to get 'crossOrigin' bool value")
    }

    crossOrigin = object.crossOrigin
  }

  return { type: clientType, challenge, origin, crossOrigin }
}
