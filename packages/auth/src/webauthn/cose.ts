import { createPublicKey, verify } from "node:crypto"
import { encodeBase64urlNoPadding, encodeHexLowerCase } from "@oslojs/encoding"
import { createAssertionSignatureMessage } from "./parse"

const ed25519SmallOrderKeys = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "0000000000000000000000000000000000000000000000000000000000000080",
  "0100000000000000000000000000000000000000000000000000000000000080",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85"
])

function isCanonicalEd25519Y(x: Uint8Array): boolean {
  if ((x[31]! & 0x7f) !== 0x7f) {
    return true
  }

  for (let i = 1; i < 31; i++) {
    if (x[i] !== 0xff) {
      return true
    }
  }

  return x[0]! < 0xed
}

export function verifyCOSEPublicKey(cosePublicKey: Uint8Array): number {
  if (cosePublicKey.length < 1) {
    throw new Error("invalid major type")
  }

  if (cosePublicKey[0]! >> 5 !== 5) {
    throw new Error("expected map major type")
  }

  if ((cosePublicKey[0]! & 0x1f) >= 24) {
    throw new Error("cbor map too large")
  }

  const mapSize = cosePublicKey[0]! & 0x1f

  if (mapSize < 1) {
    throw new Error("invalid map size")
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x01) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x27
    ) {
      throw new Error("expected algorithm of eddsa")
    }

    if (cosePublicKey.length < 42) {
      throw new Error("invalid eddsa public key size")
    }

    if (mapSize !== 4) {
      throw new Error("invalid eddsa public key cbor map size")
    }

    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x06) {
      throw new Error("expected curve of ed25519")
    }

    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string")
    }

    const x = cosePublicKey.slice(10, 42)

    if (!isCanonicalEd25519Y(x) || ed25519SmallOrderKeys.has(encodeHexLowerCase(x))) {
      throw new Error("invalid public key")
    }

    try {
      createPublicKey({
        key: { kty: "OKP", crv: "Ed25519", x: encodeBase64urlNoPadding(x) },
        format: "jwk"
      })
    } catch {
      throw new Error("invalid public key")
    }

    return 42
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x02) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x26
    ) {
      throw new Error("expected algorithm of es256")
    }

    if (mapSize !== 5) {
      throw new Error("invalid es256 public key cbor map size")
    }

    if (cosePublicKey.length < 77) {
      throw new Error("invalid es256 public key size")
    }

    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x01) {
      throw new Error("expected curve of p-256")
    }

    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string")
    }

    if (cosePublicKey[42] !== 0x22 || cosePublicKey[43] !== 0x58 || cosePublicKey[44] !== 32) {
      throw new Error("expected y to be a 32-byte binary string")
    }

    try {
      createES256PublicKey(cosePublicKey)
    } catch {
      throw new Error("invalid public key")
    }

    return 77
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x03) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 7 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x39 ||
      cosePublicKey[5] !== 0x01 ||
      cosePublicKey[6] !== 0x00
    ) {
      throw new Error("expected algorithm of rs256")
    }

    if (mapSize !== 4) {
      throw new Error("invalid rs256 public key cbor map size")
    }

    if (cosePublicKey.length < 272) {
      throw new Error("invalid rs256 public key size")
    }

    if (
      cosePublicKey[7] !== 0x20 ||
      cosePublicKey[8] !== 0x59 ||
      cosePublicKey[9] !== 0x01 ||
      cosePublicKey[10] !== 0x00
    ) {
      throw new Error("expected n to be a 256-byte binary string")
    }

    if (cosePublicKey[11]! >> 7 !== 1) {
      throw new Error("expected n to be 2048 bit")
    }

    if (
      cosePublicKey[267] !== 0x21 ||
      cosePublicKey[268] !== 0x43 ||
      cosePublicKey[269] !== 0x01 ||
      cosePublicKey[270] !== 0x00 ||
      cosePublicKey[271] !== 0x01
    ) {
      throw new Error("expected e of 65537")
    }

    const n = cosePublicKey.slice(11, 267)

    if ((n[255]! & 1) !== 1) {
      throw new Error("invalid public key")
    }

    try {
      createPublicKey({
        key: { kty: "RSA", n: encodeBase64urlNoPadding(n), e: "AQAB" },
        format: "jwk"
      })
    } catch {
      throw new Error("invalid public key")
    }

    return 272
  }

  throw new Error("unknown key type")
}

function createES256PublicKey(cosePublicKey: Uint8Array) {
  return createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: encodeBase64urlNoPadding(cosePublicKey.slice(10, 42)),
      y: encodeBase64urlNoPadding(cosePublicKey.slice(45, 77))
    },
    format: "jwk"
  })
}

export async function verifyAssertionSignatureWithCOSEPublicKey(
  cosePublicKey: Uint8Array,
  signature: Uint8Array,
  authenticatorData: Uint8Array,
  clientDataJSON: Uint8Array
): Promise<boolean> {
  const message = createAssertionSignatureMessage(authenticatorData, clientDataJSON)

  if (cosePublicKey.length < 1) {
    throw new Error("invalid major type")
  }

  if (cosePublicKey[0]! >> 5 !== 5) {
    throw new Error("expected map major type")
  }

  if ((cosePublicKey[0]! & 0x1f) >= 24) {
    throw new Error("cbor map too large")
  }

  const mapSize = cosePublicKey[0]! & 0x1f

  if (mapSize < 1) {
    throw new Error("invalid map size")
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x01) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x27
    ) {
      throw new Error("expected algorithm of eddsa")
    }

    if (cosePublicKey.length !== 42) {
      throw new Error("invalid eddsa public key size")
    }

    if (mapSize !== 4) {
      throw new Error("invalid eddsa public key cbor map size")
    }

    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x06) {
      throw new Error("expected curve of ed25519")
    }

    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string")
    }

    const x = cosePublicKey.slice(10, 42)

    const publicKey = await crypto.subtle.importKey("raw", x, { name: "Ed25519" }, false, [
      "verify"
    ])

    return await crypto.subtle.verify({ name: "Ed25519" }, publicKey, signature.slice(), message)
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x02) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 5 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x26
    ) {
      throw new Error("expected algorithm of es256")
    }

    if (mapSize !== 5) {
      throw new Error("invalid es256 public key cbor map size")
    }

    if (cosePublicKey.length !== 77) {
      throw new Error("invalid es256 public key size")
    }

    if (cosePublicKey[5] !== 0x20 || cosePublicKey[6] !== 0x01) {
      throw new Error("expected curve of p-256")
    }

    if (cosePublicKey[7] !== 0x21 || cosePublicKey[8] !== 0x58 || cosePublicKey[9] !== 32) {
      throw new Error("expected x to be a 32-byte binary string")
    }

    if (cosePublicKey[42] !== 0x22 || cosePublicKey[43] !== 0x58 || cosePublicKey[44] !== 32) {
      throw new Error("expected y to be a 32-byte binary string")
    }

    const publicKey = createES256PublicKey(cosePublicKey)

    try {
      return verify("sha256", message, publicKey, signature)
    } catch {
      return false
    }
  }

  if (cosePublicKey.length > 2 && cosePublicKey[1] === 0x01 && cosePublicKey[2] === 0x03) {
    if (
      mapSize < 2 ||
      cosePublicKey.length < 7 ||
      cosePublicKey[3] !== 0x03 ||
      cosePublicKey[4] !== 0x39 ||
      cosePublicKey[5] !== 0x01 ||
      cosePublicKey[6] !== 0x00
    ) {
      throw new Error("expected algorithm of rs256")
    }

    if (mapSize !== 4) {
      throw new Error("invalid rs256 public key cbor map size")
    }

    if (cosePublicKey.length !== 272) {
      throw new Error("invalid rs256 public key size")
    }

    if (
      cosePublicKey[7] !== 0x20 ||
      cosePublicKey[8] !== 0x59 ||
      cosePublicKey[9] !== 0x01 ||
      cosePublicKey[10] !== 0x00
    ) {
      throw new Error("expected n to be a 256-byte binary string")
    }

    const n = cosePublicKey.slice(11, 267)

    if ((n[0]! & 0x80) === 0) {
      throw new Error("expected n to be 2048 bits")
    }

    if (
      cosePublicKey[267] !== 0x21 ||
      cosePublicKey[268] !== 0x43 ||
      cosePublicKey[269] !== 0x01 ||
      cosePublicKey[270] !== 0x00 ||
      cosePublicKey[271] !== 0x01
    ) {
      throw new Error("expected e of 65537")
    }

    const publicKey = createPublicKey({
      key: { kty: "RSA", n: encodeBase64urlNoPadding(n), e: "AQAB" },
      format: "jwk"
    })

    try {
      return verify("sha256", message, publicKey, signature)
    } catch {
      return false
    }
  }

  throw new Error("unknown key type")
}
