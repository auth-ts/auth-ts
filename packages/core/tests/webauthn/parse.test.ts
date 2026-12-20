import { describe, expect, it } from "vitest"
import { base64urlToBytes } from "../../src/shared/base64url"
import { InvalidOrUnknownCosePublicKeyError } from "../../src/webauthn/cose"
import {
  parseAuthenticatorData,
  parseClientDataJSON
} from "../../src/webauthn/parse"
import { required } from "../helpers/required"
import {
  AUTHENTICATOR_FLAG,
  createAuthenticator,
  credProtect,
  VERIFIED
} from "../helpers/webauthn"

const decode = (value: string) => required(base64urlToBytes(value), "base64url")

const clientData = (value: unknown) =>
  parseClientDataJSON(new TextEncoder().encode(JSON.stringify(value)))

const CLIENT_DATA = {
  type: "webauthn.get",
  challenge: "AQID",
  origin: "https://app.example.com",
  crossOrigin: false
}

describe("parseAuthenticatorData", () => {
  it("reads a registration: flags, AAGUID, credential id and public key", async () => {
    const aaguid = crypto.getRandomValues(new Uint8Array(16))
    const authenticator = await createAuthenticator(aaguid)

    const parsed = parseAuthenticatorData(
      decode(
        await authenticator.registration({
          flags:
            VERIFIED |
            AUTHENTICATOR_FLAG.AT |
            AUTHENTICATOR_FLAG.BE |
            AUTHENTICATOR_FLAG.BS,
          signCount: 7
        })
      )
    )

    expect(parsed).toMatchObject({
      userPresent: true,
      userVerified: true,
      backupEligible: true,
      backedUp: true,
      signCount: 7,
      credentialProtectionPolicy: 0
    })
    expect(parsed.attestedCredential?.aaguid).toEqual(aaguid)
    expect(parsed.attestedCredential?.credentialId).toEqual(
      decode(authenticator.webauthnCredentialId)
    )
    expect(parsed.attestedCredential?.cosePublicKey).toEqual(
      decode(authenticator.cosePublicKey)
    )
  })

  it("reads an assertion, which carries no credential", async () => {
    const authenticator = await createAuthenticator()
    const { webauthnAuthenticatorData } = await authenticator.assertion(
      "AQID",
      { flags: AUTHENTICATOR_FLAG.UP }
    )

    const parsed = parseAuthenticatorData(decode(webauthnAuthenticatorData))

    expect(parsed).toMatchObject({
      userPresent: true,
      userVerified: false,
      backupEligible: false,
      backedUp: false
    })
    expect(parsed.attestedCredential).toBeUndefined()
  })

  it.each([1, 2, 3])("reads credProtect %i", async (policy) => {
    const authenticator = await createAuthenticator()

    const parsed = parseAuthenticatorData(
      decode(
        await authenticator.registration({ extensions: credProtect(policy) })
      )
    )

    expect(parsed.credentialProtectionPolicy).toBe(policy)
    expect(parsed.attestedCredential?.cosePublicKey).toHaveLength(77)
  })

  it("refuses anything it does not recognise", async () => {
    const authenticator = await createAuthenticator()
    const registration = decode(await authenticator.registration())
    const refused = [
      new Uint8Array(36),
      registration.subarray(0, 54),
      registration.subarray(0, 60),
      decode(await authenticator.registration({ trailing: new Uint8Array(1) })),
      decode(
        await authenticator.registration({
          credentialId: new Uint8Array(1024)
        })
      ),
      decode(await authenticator.registration({ extensions: credProtect(0) })),
      decode(await authenticator.registration({ extensions: credProtect(4) })),
      decode(
        await authenticator.registration({
          extensions: Uint8Array.from([0xa1, 0x61, 0x78, 0x01])
        })
      ),
      decode(
        await authenticator.registration({
          extensions: credProtect(3),
          trailing: new Uint8Array(1)
        })
      ),
      decode(
        await authenticator.registration({
          flags: VERIFIED | AUTHENTICATOR_FLAG.AT | AUTHENTICATOR_FLAG.ED
        })
      )
    ]

    for (const [index, bytes] of refused.entries()) {
      expect(() => parseAuthenticatorData(bytes), `case ${index}`).toThrow()
    }
  })

  it("names an unsupported public key as that, not as bad data", async () => {
    const authenticator = await createAuthenticator()
    const es384 = Uint8Array.from([
      0xa5,
      0x01,
      0x02,
      0x03,
      0x38,
      0x22,
      0x20,
      0x02,
      0x21,
      0x58,
      0x30,
      ...new Uint8Array(48),
      0x22,
      0x58,
      0x30,
      ...new Uint8Array(48)
    ])

    const registration = decode(
      await authenticator.registration({ publicKey: es384 })
    )

    expect(() => parseAuthenticatorData(registration)).toThrow(
      InvalidOrUnknownCosePublicKeyError
    )
  })
})

describe("parseClientDataJSON", () => {
  it("reads type, challenge, origin and crossOrigin", () => {
    expect(clientData({ ...CLIENT_DATA, crossOrigin: true })).toEqual({
      type: "webauthn.get",
      challenge: Uint8Array.from([1, 2, 3]),
      origin: "https://app.example.com",
      crossOrigin: true
    })
    const { crossOrigin, ...withoutCrossOrigin } = CLIENT_DATA
    expect(clientData(withoutCrossOrigin).crossOrigin).toBe(crossOrigin)
  })

  it.each([
    ["a missing type", { ...CLIENT_DATA, type: undefined }],
    ["another type", { ...CLIENT_DATA, type: "payment.get" }],
    ["a padded challenge", { ...CLIENT_DATA, challenge: "AQI=" }],
    ["a standard base64 challenge", { ...CLIENT_DATA, challenge: "+/+/" }],
    ["a challenge that is not a string", { ...CLIENT_DATA, challenge: 1 }],
    ["an origin that is not a string", { ...CLIENT_DATA, origin: null }],
    ["a crossOrigin that is not a boolean", { ...CLIENT_DATA, crossOrigin: 1 }],
    ["an array", [CLIENT_DATA]],
    ["a string", "webauthn.get"],
    ["null", null]
  ])("refuses %s", (_, value) => {
    expect(() => clientData(value)).toThrow()
  })

  it("refuses bytes that are not JSON or not UTF-8", () => {
    expect(() => parseClientDataJSON(new TextEncoder().encode("{"))).toThrow()
    expect(() => parseClientDataJSON(Uint8Array.from([0xff, 0xfe]))).toThrow()
  })
})
