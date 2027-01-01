import { decodeBase64urlIgnorePadding } from "@oslojs/encoding"
import { constantTimeCompare, sha256 } from "../crypto"
import type { PasskeyAlgorithm } from "../passkey_algorithms"
import { parseCOSEPublicKey } from "./cose"

export const credentialProtectionPolicyUndefined = 0
export const credentialProtectionPolicyUserVerificationOptional = 1
export const credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList = 2
export const credentialProtectionPolicyUserVerificationRequired = 3

export interface AttestedCredential {
  aaguid: Uint8Array
  credentialId: Uint8Array
  cosePublicKey: Uint8Array
  algorithm: PasskeyAlgorithm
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

const maxCborDepth = 8
const utf8FatalDecoder = new TextDecoder("utf-8", { fatal: true })

interface CborCursor {
  bytes: Uint8Array
  view: DataView
  offset: number
}

type CborValue =
  | { type: "uint"; value: bigint }
  | { type: "text"; value: string }
  | { type: "other" }

function readCborArgument(cursor: CborCursor, additionalInfo: number): bigint {
  if (additionalInfo < 24) {
    return BigInt(additionalInfo)
  }

  if (additionalInfo === 24) {
    if (cursor.offset + 1 > cursor.bytes.length) {
      throw new Error("truncated cbor item")
    }

    const value = cursor.view.getUint8(cursor.offset)
    cursor.offset += 1
    return BigInt(value)
  }

  if (additionalInfo === 25) {
    if (cursor.offset + 2 > cursor.bytes.length) {
      throw new Error("truncated cbor item")
    }

    const value = cursor.view.getUint16(cursor.offset, false)
    cursor.offset += 2
    return BigInt(value)
  }

  if (additionalInfo === 26) {
    if (cursor.offset + 4 > cursor.bytes.length) {
      throw new Error("truncated cbor item")
    }

    const value = cursor.view.getUint32(cursor.offset, false)
    cursor.offset += 4
    return BigInt(value)
  }

  if (additionalInfo === 27) {
    if (cursor.offset + 8 > cursor.bytes.length) {
      throw new Error("truncated cbor item")
    }

    const value = cursor.view.getBigUint64(cursor.offset, false)
    cursor.offset += 8
    return value
  }

  throw new Error("unsupported or invalid cbor additional info")
}

function readCborItem(cursor: CborCursor, depth: number): CborValue {
  if (depth > maxCborDepth) {
    throw new Error("cbor nesting depth exceeded")
  }

  if (cursor.offset >= cursor.bytes.length) {
    throw new Error("truncated cbor item")
  }

  const initialByte = cursor.bytes[cursor.offset]!
  cursor.offset += 1

  const majorType = initialByte >> 5
  const additionalInfo = initialByte & 0x1f

  if (majorType === 0) {
    return { type: "uint", value: readCborArgument(cursor, additionalInfo) }
  }

  if (majorType === 1) {
    readCborArgument(cursor, additionalInfo)
    return { type: "other" }
  }

  if (majorType === 2 || majorType === 3) {
    const length = readCborArgument(cursor, additionalInfo)
    const remaining = BigInt(cursor.bytes.length - cursor.offset)

    if (length > remaining) {
      throw new Error("truncated cbor string")
    }

    const byteLength = Number(length)
    const start = cursor.offset
    cursor.offset += byteLength

    if (majorType === 3) {
      let text: string

      try {
        text = utf8FatalDecoder.decode(cursor.bytes.subarray(start, start + byteLength))
      } catch {
        throw new Error("invalid utf-8 in cbor text string")
      }

      return { type: "text", value: text }
    }

    return { type: "other" }
  }

  if (majorType === 4) {
    const length = readCborArgument(cursor, additionalInfo)
    const remaining = BigInt(cursor.bytes.length - cursor.offset)

    if (length > remaining) {
      throw new Error("truncated cbor array")
    }

    const count = Number(length)

    for (let i = 0; i < count; i++) {
      readCborItem(cursor, depth + 1)
    }

    return { type: "other" }
  }

  if (majorType === 5) {
    const length = readCborArgument(cursor, additionalInfo)
    const remaining = BigInt(cursor.bytes.length - cursor.offset)

    if (length * 2n > remaining) {
      throw new Error("truncated cbor map")
    }

    const count = Number(length)

    for (let i = 0; i < count; i++) {
      readCborItem(cursor, depth + 1)
      readCborItem(cursor, depth + 1)
    }

    return { type: "other" }
  }

  if (majorType === 6) {
    readCborArgument(cursor, additionalInfo)
    readCborItem(cursor, depth + 1)
    return { type: "other" }
  }

  if (additionalInfo < 24) {
    return { type: "other" }
  }

  if (additionalInfo === 24) {
    if (cursor.offset + 1 > cursor.bytes.length) {
      throw new Error("truncated cbor simple value")
    }

    const simpleValue = cursor.bytes[cursor.offset]!
    cursor.offset += 1

    if (simpleValue < 32) {
      throw new Error("invalid cbor simple value")
    }

    return { type: "other" }
  }

  if (additionalInfo === 25) {
    if (cursor.offset + 2 > cursor.bytes.length) {
      throw new Error("truncated cbor float")
    }

    cursor.offset += 2
    return { type: "other" }
  }

  if (additionalInfo === 26) {
    if (cursor.offset + 4 > cursor.bytes.length) {
      throw new Error("truncated cbor float")
    }

    cursor.offset += 4
    return { type: "other" }
  }

  if (additionalInfo === 27) {
    if (cursor.offset + 8 > cursor.bytes.length) {
      throw new Error("truncated cbor float")
    }

    cursor.offset += 8
    return { type: "other" }
  }

  throw new Error("unsupported or invalid cbor additional info")
}

function parseAuthenticatorExtensions(extensions: Uint8Array): number {
  if (extensions.length < 1) {
    throw new Error("invalid extensions cbor map")
  }

  const cursor: CborCursor = {
    bytes: extensions,
    view: new DataView(extensions.buffer, extensions.byteOffset, extensions.byteLength),
    offset: 0
  }

  const initialByte = cursor.bytes[cursor.offset]!
  cursor.offset += 1

  if (initialByte >> 5 !== 5) {
    throw new Error("expected map major type")
  }

  const length = readCborArgument(cursor, initialByte & 0x1f)
  const remaining = BigInt(cursor.bytes.length - cursor.offset)

  if (length * 2n > remaining) {
    throw new Error("truncated cbor map")
  }

  const mapSize = Number(length)
  let credentialProtectionPolicy = credentialProtectionPolicyUndefined
  const seenKeys = new Set<string>()

  for (let i = 0; i < mapSize; i++) {
    const key = readCborItem(cursor, 1)
    const value = readCborItem(cursor, 1)

    if (key.type !== "text") {
      throw new Error("invalid extension key")
    }

    if (seenKeys.has(key.value)) {
      throw new Error("duplicate extension key")
    }

    seenKeys.add(key.value)

    if (key.value === "credProtect") {
      if (value.type === "uint" && value.value === 1n) {
        credentialProtectionPolicy = credentialProtectionPolicyUserVerificationOptional
      } else if (value.type === "uint" && value.value === 2n) {
        credentialProtectionPolicy =
          credentialProtectionPolicyUserVerificationOptionalWithCredentialIDList
      } else if (value.type === "uint" && value.value === 3n) {
        credentialProtectionPolicy = credentialProtectionPolicyUserVerificationRequired
      } else {
        throw new Error("invalid or unknown credProtect value")
      }
    }
  }

  if (cursor.offset !== extensions.length) {
    throw new Error("left over bytes")
  }

  return credentialProtectionPolicy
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

    if (credentialIdLength < 1 || credentialIdLength > 1023) {
      throw new Error("invalid credential id size")
    }

    const credentialId = authenticatorDataBytes.slice(55, 55 + credentialIdLength)

    let publicKey

    try {
      publicKey = parseCOSEPublicKey(authenticatorDataBytes.subarray(55 + credentialIdLength))
    } catch (error) {
      throw new InvalidOrUnknownCOSEPublicKeyError(error as Error)
    }

    attestedCredentialData = {
      aaguid,
      credentialId,
      cosePublicKey: authenticatorDataBytes.slice(
        55 + credentialIdLength,
        55 + credentialIdLength + publicKey.size
      ),
      algorithm: publicKey.algorithm
    }

    attestedCredentialDataSize = 18 + credentialIdLength + publicKey.size
  }

  let credentialProtectionPolicy = credentialProtectionPolicyUndefined

  if (extensionDataIncluded) {
    const extensions = authenticatorDataBytes.slice(37 + attestedCredentialDataSize)
    credentialProtectionPolicy = parseAuthenticatorExtensions(extensions)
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
  // Browsers only add it when another site has the page in a frame.
  topOrigin: string | null
}

export function parseClientDataJSON(clientDataJSON: Uint8Array): Client {
  let clientDataJSONObject: unknown

  try {
    clientDataJSONObject = JSON.parse(utf8FatalDecoder.decode(clientDataJSON))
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

  let topOrigin: string | null = null

  if ("topOrigin" in object) {
    if (typeof object.topOrigin !== "string") {
      throw new Error("failed to get 'topOrigin' string value")
    }

    topOrigin = object.topOrigin
  }

  return { type: clientType, challenge, origin, crossOrigin, topOrigin }
}
