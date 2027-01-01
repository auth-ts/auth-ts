import { Buffer } from "node:buffer"
import { createPublicKey, type KeyObject, verify } from "node:crypto"
import { decodeHex, encodeHexLowerCase } from "@oslojs/encoding"
import type { PasskeyAlgorithm } from "../passkey_algorithms"
import { createAssertionSignatureMessage } from "./parse"

interface COSEAlgorithm {
  // https://www.iana.org/assignments/cose/cose.xhtml#algorithms
  id: number
  hash: "sha256" | "sha384" | null
  // WebAuthn only allows one encoding of each key. Text is hex that's always the same, and a number is the
  // length of a value of the key.
  cose: (string | number)[]
  // What goes around those values in the format that node:crypto reads.
  spki: [start: string, end: string]
}

// ML-DSA is from RFC 9964. In the order that new passkeys prefer.
const coseAlgorithms: Record<PasskeyAlgorithm, COSEAlgorithm> = {
  "ML-DSA-65": {
    id: -49,
    hash: null,
    cose: ["a30107033830205907a0", 1952],
    spki: ["308207b2300b0609608648016503040312038207a100", ""]
  },
  "ML-DSA-44": {
    id: -48,
    hash: null,
    cose: ["a3010703382f20590520", 1312],
    spki: ["30820532300b06096086480165030403110382052100", ""]
  },
  "ML-DSA-87": {
    id: -50,
    hash: null,
    cose: ["a3010703383120590a20", 2592],
    spki: ["30820a32300b060960864801650304031303820a2100", ""]
  },
  ES384: {
    id: -35,
    hash: "sha384",
    cose: ["a501020338222002215830", 48, "225830", 48],
    spki: ["3076301006072a8648ce3d020106052b8104002203620004", ""]
  },
  RS256: {
    id: -257,
    hash: "sha256",
    cose: ["a401030339010020590100", 256, "2143010001"],
    spki: ["30820122300d06092a864886f70d01010105000382010f003082010a0282010100", "0203010001"]
  },
  ES256: {
    id: -7,
    hash: "sha256",
    cose: ["a5010203262001215820", 32, "225820", 32],
    spki: ["3059301306072a8648ce3d020106082a8648ce3d03010703420004", ""]
  }
}

export const passkeyAlgorithms: PasskeyAlgorithm[] = Object.keys(
  coseAlgorithms
) as PasskeyAlgorithm[]

export function getCOSEAlgorithmId(algorithm: PasskeyAlgorithm): number {
  return coseAlgorithms[algorithm].id
}

export interface COSEPublicKey {
  algorithm: PasskeyAlgorithm
  /** What follows it in authenticator data are extensions. */
  size: number
  publicKey: KeyObject
}

// Returns null if it isn't a key for this algorithm.
function readKey(
  bytes: Uint8Array,
  parts: readonly (string | number)[]
): { size: number; values: Uint8Array[] } | null {
  const values: Uint8Array[] = []
  let size = 0

  for (const part of parts) {
    const length = typeof part === "string" ? part.length / 2 : part
    const value = bytes.subarray(size, size + length)
    size += length

    if (typeof part === "number") {
      values.push(value)
    } else if (encodeHexLowerCase(value) !== part) {
      return null
    }
  }

  return bytes.length < size ? null : { size, values }
}

/** Reads the key at the start of the bytes. Registrations and signatures use the same rules. */
export function parseCOSEPublicKey(bytes: Uint8Array): COSEPublicKey {
  for (const algorithm of passkeyAlgorithms) {
    const { cose, spki } = coseAlgorithms[algorithm]
    const read = readKey(bytes, cose)

    if (read === null) {
      continue
    }

    const { size, values } = read

    // node:crypto accepts other moduli. This one has exactly 2048 bits, and is never even.
    if (algorithm === "RS256" && (values[0]![0]! < 0x80 || values[0]![255]! % 2 === 0)) {
      throw new Error("invalid public key")
    }

    const key = Buffer.concat([decodeHex(spki[0]), ...values, decodeHex(spki[1])])

    try {
      // Also checks that the point is on the curve.
      return {
        algorithm,
        size,
        publicKey: createPublicKey({ key, format: "der", type: "spki" })
      }
    } catch {
      throw new Error("invalid public key")
    }
  }

  throw new Error("unsupported public key")
}

export function verifyAssertionSignatureWithCOSEPublicKey(
  cosePublicKey: Uint8Array,
  signature: Uint8Array,
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array
): boolean {
  const { algorithm, size, publicKey } = parseCOSEPublicKey(cosePublicKey)

  if (size !== cosePublicKey.length) {
    throw new Error("left over bytes")
  }

  const message = createAssertionSignatureMessage(authenticatorData, clientDataJSON)

  try {
    return verify(coseAlgorithms[algorithm].hash, message, publicKey, signature)
  } catch {
    return false
  }
}
