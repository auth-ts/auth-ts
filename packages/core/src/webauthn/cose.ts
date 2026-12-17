import { toHex } from "../lib/hash"
import { bytesToBase64url } from "../shared/base64url"

/** A malformed or unsupported COSE public key. */
export class InvalidOrUnknownCosePublicKeyError extends Error {}

const P256_PRIME = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n
const P256_B =
  0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn

// Relies on CTAP 2.1 canonical map order.
function parseCosePublicKey(cosePublicKey: Uint8Array<ArrayBuffer>) {
  const is = (offset: number, ...bytes: number[]) =>
    bytes.every((byte, index) => cosePublicKey[offset + index] === byte)
  const [head = 0] = cosePublicKey
  const mapSize = head >> 5 === 5 && (head & 0x1f) < 24 ? head & 0x1f : 0

  if (
    is(1, 0x01, 0x01, 0x03, 0x27) &&
    mapSize === 4 &&
    cosePublicKey.length >= 42 &&
    is(5, 0x20, 0x06, 0x21, 0x58, 32)
  ) {
    return {
      algorithm: "Ed25519",
      size: 42,
      x: cosePublicKey.subarray(10, 42)
    } as const
  }
  if (
    is(1, 0x01, 0x02, 0x03, 0x26) &&
    mapSize === 5 &&
    cosePublicKey.length >= 77 &&
    is(5, 0x20, 0x01, 0x21, 0x58, 32) &&
    is(42, 0x22, 0x58, 32)
  ) {
    return {
      algorithm: "ES256",
      size: 77,
      x: cosePublicKey.subarray(10, 42),
      y: cosePublicKey.subarray(45, 77)
    } as const
  }
  if (
    is(1, 0x01, 0x03, 0x03, 0x39, 0x01, 0x00) &&
    mapSize === 4 &&
    cosePublicKey.length >= 272 &&
    is(7, 0x20, 0x59, 0x01, 0x00) &&
    (cosePublicKey[11] ?? 0) >> 7 === 1 &&
    is(267, 0x21, 0x43, 0x01, 0x00, 0x01)
  ) {
    return {
      algorithm: "RS256",
      size: 272,
      n: cosePublicKey.subarray(11, 267)
    } as const
  }

  throw new InvalidOrUnknownCosePublicKeyError("invalid or unknown key")
}

/** Byte length of the leading COSE key. */
export function verifyCosePublicKey(bytes: Uint8Array<ArrayBuffer>) {
  const key = parseCosePublicKey(bytes)
  if (key.algorithm === "ES256") {
    const x = BigInt(`0x${toHex(key.x)}`)
    const y = BigInt(`0x${toHex(key.y)}`)
    if (
      x >= P256_PRIME ||
      y >= P256_PRIME ||
      (y * y - (x * x * x - 3n * x + P256_B)) % P256_PRIME !== 0n
    ) {
      throw new InvalidOrUnknownCosePublicKeyError("invalid public key")
    }
  }

  return key.size
}

// Web Crypto wants fixed-width r and s
function ecdsaSignatureFromAsn1(signature: Uint8Array<ArrayBuffer>) {
  const contentLength = signature.length - 2
  if (
    signature[0] !== 0x30 ||
    signature[1] !== contentLength ||
    contentLength >= 0x80
  ) {
    return null
  }

  const raw = new Uint8Array(64)
  let offset = 2
  for (const end of [32, 64]) {
    const length = signature[offset + 1] ?? 0
    const integer = signature.subarray(offset + 2, offset + 2 + length)
    const [first = 0x80, second = 0x80] = integer
    const padded = first === 0 && length > 1
    if (
      signature[offset] !== 0x02 ||
      integer.length !== length ||
      first >= 0x80 ||
      (padded && second < 0x80) ||
      length - Number(padded) > 32
    ) {
      return null
    }
    raw.set(integer.subarray(Number(padded)), end - length + Number(padded))
    offset += 2 + length
  }

  return offset === signature.length ? raw : null
}

/** `authenticatorData || SHA-256(clientDataJSON)`, which an assertion signs. */
export async function createAssertionSignatureMessage(
  authenticatorData: Uint8Array<ArrayBuffer>,
  clientDataJSON: Uint8Array<ArrayBuffer>
) {
  const message = new Uint8Array(authenticatorData.length + 32)
  message.set(authenticatorData)
  message.set(
    new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON)),
    authenticatorData.length
  )

  return message
}

/** Whether the credential signed this assertion. */
export async function verifyAssertionSignatureWithCosePublicKey(
  cosePublicKey: Uint8Array<ArrayBuffer>,
  signature: Uint8Array<ArrayBuffer>,
  authenticatorData: Uint8Array<ArrayBuffer>,
  clientDataJSON: Uint8Array<ArrayBuffer>
) {
  const message = await createAssertionSignatureMessage(
    authenticatorData,
    clientDataJSON
  )
  const key = parseCosePublicKey(cosePublicKey)
  if (key.size !== cosePublicKey.length) {
    throw new InvalidOrUnknownCosePublicKeyError("invalid public key size")
  }

  try {
    if (key.algorithm === "Ed25519") {
      const publicKey = await crypto.subtle.importKey(
        "raw",
        key.x,
        "Ed25519",
        false,
        ["verify"]
      )

      return await crypto.subtle.verify(
        "Ed25519",
        publicKey,
        signature,
        message
      )
    }

    if (key.algorithm === "ES256") {
      const rawSignature = ecdsaSignatureFromAsn1(signature)
      if (!rawSignature) return false
      const publicKey = await crypto.subtle.importKey(
        "raw",
        new Uint8Array([0x04, ...key.x, ...key.y]),
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"]
      )

      return await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        publicKey,
        rawSignature,
        message
      )
    }

    const publicKey = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: bytesToBase64url(key.n), e: "AQAB" },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    )

    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      signature,
      message
    )
  } catch {
    return false
  }
}
