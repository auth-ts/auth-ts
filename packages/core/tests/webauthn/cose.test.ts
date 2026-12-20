import { describe, expect, it, vi } from "vitest"
import { hexToBytes } from "../../src/lib/hash"
import { base64urlToBytes } from "../../src/shared/base64url"
import {
  createAssertionSignatureMessage,
  InvalidOrUnknownCosePublicKeyError,
  verifyAssertionSignatureWithCosePublicKey,
  verifyCosePublicKey
} from "../../src/webauthn/cose"
import { required } from "../helpers/required"
import { coseEs256, derSignature } from "../helpers/webauthn"

const ED25519 =
  "a40101032720062158206ec3cf7561fc5cf88ca627371e7cf6a60e79b5bdca453334bdd3b17eb394c184"
const ES256 =
  "a501020326200121582065eda5a12577c2bae829437fe338701a10aaa375e1bb5b5de108de439c08551d2258201e52ed75701163f7f9e40ddf9f341b3dc9ba860af7e0ca7ca7e9eecd0084d19c"
const RS256 =
  "a401030339010020590100a99d6d5520398aeb194a193bd101362acf17d25fe1b9d2e3f63892f504797e82b461bd1cd21b734b1027bbfcfcaefcc23871b7879240b5cb7a3793bc5a106187314edcb012ababfafbab025dcf296094ff0a90decb4849acb6edaf0a4dabdf72963d51aa369de31163999933c1101fd47cd5437da84735653401932456dca8eb90c1df795d91311dd2c021ff78053464a5bd8d250a49ce7c0f4ada955cbd0f17081369f6d346c8d152b6fdb18ad87ba1335640a8e42534641355963590640a9b221cdf128cdeca076666d8d327a4b347be809c6d914452164131e609df068c8436db90729a4e8826a6636ef5946a83916d87edeb80f4b2ec30965e6a68da09592143010001"

const bytes = (hex: string) => new Uint8Array(hexToBytes(hex))
const authenticatorData = crypto.getRandomValues(new Uint8Array(37))
const clientDataJSON = new TextEncoder().encode('{"type":"webauthn.get"}')

async function es256() {
  const keys = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  )
  const point = new Uint8Array(
    await crypto.subtle.exportKey("raw", keys.publicKey)
  )
  const raw = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      await createAssertionSignatureMessage(authenticatorData, clientDataJSON)
    )
  )

  return {
    cose: coseEs256(point.subarray(1, 33), point.subarray(33)),
    raw,
    signature: derSignature(raw)
  }
}

const verify = (cose: Uint8Array<ArrayBuffer>, signature: Uint8Array) =>
  verifyAssertionSignatureWithCosePublicKey(
    cose,
    new Uint8Array(signature),
    authenticatorData,
    clientDataJSON
  )

describe("verifyCosePublicKey", () => {
  it.each([
    ["Ed25519", ED25519, 42],
    ["ES256", ES256, 77],
    ["RS256", RS256, 272]
  ])("sizes a %s key, with or without bytes after it", (_, hex, size) => {
    expect(verifyCosePublicKey(bytes(hex))).toBe(size)
    expect(verifyCosePublicKey(bytes(`${hex}a16b6372`))).toBe(size)
  })

  it.each([
    ["an empty input", ""],
    ["a truncated Ed25519 key", ED25519.slice(0, -2)],
    ["a truncated ES256 key", ES256.slice(0, -2)],
    ["a truncated RS256 key", RS256.slice(0, -2)],
    ["an ES256 map of the wrong size", `a4${ES256.slice(2)}`],
    ["ES384", `a501020338222002${ES256.slice(16)}`],
    ["ES256K", `a501020326200821${ES256.slice(16)}`],
    ["a P-256 point off the curve", `${ES256.slice(0, -2)}9d`],
    ["an RSA modulus under 2048 bits", RS256.replace("a99d6d55", "299d6d55")],
    ["an RSA exponent other than 65537", `${RS256.slice(0, -2)}03`],
    ["a non-canonical key order", `a503260102${ES256.slice(10)}`]
  ])("refuses %s", (_, hex) => {
    expect(() => verifyCosePublicKey(bytes(hex))).toThrow(
      InvalidOrUnknownCosePublicKeyError
    )
  })

  it("refuses a coordinate at or past the field prime", () => {
    const key = bytes(ES256)
    key.fill(0xff, 10, 42)

    expect(() => verifyCosePublicKey(key)).toThrow(
      InvalidOrUnknownCosePublicKeyError
    )
  })
})

describe("verifyAssertionSignatureWithCosePublicKey", () => {
  it("verifies ES256 signatures of every ASN.1 length", async () => {
    const lengths = new Set<number>()
    for (let round = 0; round < 48; round++) {
      const { cose, signature } = await es256()
      lengths.add(signature.length)
      expect(await verify(cose, signature)).toBe(true)
    }

    expect(lengths.size).toBeGreaterThan(1)
  })

  it("refuses an ES256 signature that is tampered, raw or padded", async () => {
    const { cose, raw, signature } = await es256()
    const tampered = Uint8Array.from(signature)
    tampered[10] = required(tampered[10], "byte") ^ 1

    expect(await verify(cose, tampered)).toBe(false)
    expect(await verify(cose, raw)).toBe(false)
    expect(await verify(cose, Uint8Array.from([...signature, 0]))).toBe(false)
    expect(await verify(cose, new Uint8Array())).toBe(false)
  })

  it("refuses a signature over other data", async () => {
    const { cose, signature } = await es256()

    expect(
      await verifyAssertionSignatureWithCosePublicKey(
        cose,
        signature,
        authenticatorData,
        new TextEncoder().encode('{"type":"webauthn.create"}')
      )
    ).toBe(false)
  })

  it("verifies Ed25519", async () => {
    const keys = (await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify"
    ])) as CryptoKeyPair
    const x = new Uint8Array(
      await crypto.subtle.exportKey("raw", keys.publicKey)
    )
    const cose = Uint8Array.from([...bytes(ED25519).subarray(0, 10), ...x])
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        "Ed25519",
        keys.privateKey,
        await createAssertionSignatureMessage(authenticatorData, clientDataJSON)
      )
    )

    expect(await verify(cose, signature)).toBe(true)
    signature[3] = required(signature[3], "byte") ^ 1
    expect(await verify(cose, signature)).toBe(false)
  })

  it("verifies RS256", async () => {
    const keys = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256"
      },
      true,
      ["sign", "verify"]
    )
    const { n } = await crypto.subtle.exportKey("jwk", keys.publicKey)
    const modulus = required(base64urlToBytes(required(n, "n")), "modulus")
    const cose = Uint8Array.from([
      ...bytes(RS256).subarray(0, 11),
      ...modulus,
      ...bytes(RS256).subarray(267)
    ])
    const signature = new Uint8Array(
      await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        keys.privateKey,
        await createAssertionSignatureMessage(authenticatorData, clientDataJSON)
      )
    )

    expect(await verify(cose, signature)).toBe(true)
    signature[3] = required(signature[3], "byte") ^ 1
    expect(await verify(cose, signature)).toBe(false)
  })

  it("answers false for a stored RSA key with an even modulus", async () => {
    const cose = bytes(RS256)
    cose[266] = required(cose[266], "byte") & 0xfe

    expect(await verify(cose, new Uint8Array(256))).toBe(false)
  })

  it.each([
    ["Ed25519", ED25519, new Uint8Array(64)],
    ["ES256", ES256, derSignature(new Uint8Array(64).fill(1))],
    ["RS256", RS256, new Uint8Array(256)]
  ])(
    "answers false when a stored %s key cannot be imported or used",
    async (_, hex, signature) => {
      for (const method of ["importKey", "verify"] as const) {
        const failing = vi
          .spyOn(crypto.subtle, method)
          .mockRejectedValueOnce(new DOMException("Invalid key", "DataError"))

        expect(await verify(bytes(hex), signature)).toBe(false)
        expect(failing).toHaveBeenCalledOnce()
        failing.mockRestore()
      }
    }
  )

  it("throws for a stored key with bytes after it", async () => {
    const { cose, signature } = await es256()

    await expect(
      verify(Uint8Array.from([...cose, 0]), signature)
    ).rejects.toThrow(InvalidOrUnknownCosePublicKeyError)
  })
})
