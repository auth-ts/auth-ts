import { createHash } from "node:crypto"
import { describe, expect, test } from "vitest"
import { verifyCOSEPublicKey } from "../src/webauthn/cose"
import { parseAuthenticatorData, parseClientDataJSON } from "../src/webauthn/parse"
import {
  createPasskeyRegistrationCredential,
  createTestApp,
  expectOk,
  password,
  registerPasskey,
  signUp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { createPasskey, type PasskeyAlgorithm } from "./helpers/passkey"

const emailAddress = "user@example.com"

test.each<PasskeyAlgorithm>(["ES256", "EdDSA", "RS256"])(
  "registers an %s passkey",
  async (algorithm) => {
    const app = await createTestApp()
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const passkey = createPasskey({ algorithm })
    await registerPasskey(app, browser, passkey, "Laptop")

    expect(await app.auth.getUserPasskeys(userId)).toMatchObject([{ userId, name: "Laptop" }])

    expect(app.emails.at(-1)).toEqual({
      type: "sendPasskeyRegisteredNotificationEmail",
      emailAddress,
      value: "Laptop"
    })

    expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])

    expect(await browser.sendAction("get_webauthn_credential_ids")).toMatchObject({
      values: { webauthnCredentialIds: [passkey.credentialId] }
    })
  }
)

test("takes the steps of a registration in order", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_passkey_registration"))
  const credential = await createPasskeyRegistrationCredential(app, browser)
  const setCredential = "set_passkey_registration_passkey_webauthn_credential"
  const setName = "set_passkey_registration_passkey_name"

  expect(await browser.run(setCredential, credential)).toBe("identity_not_verified")
  expect(await browser.run(setName, { passkeyName: "Laptop" })).toBe("identity_not_verified")
  await verifyIdentityWithEmailCode(app, browser)

  expect(await browser.run(setName, { passkeyName: "Laptop" })).toBe("webauthn_credential_not_set")

  await expectOk(browser.run(setCredential, credential))
  expect(await browser.run(setCredential, credential)).toBe("webauthn_credential_already_set")
})

test("refuses passkey data that isn't valid", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const usedPasskey = createPasskey()
  await signUp(app, browser, { passkey: usedPasskey })
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithEmailCode(app, browser)

  const { passkeyRegistrationSession } =
    await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

  const challenge = passkeyRegistrationSession.passkeyRegistrationChallenge!
  const passkey = createPasskey()
  const validCredential = passkey.createCredential(challenge)

  const setCredential = (credential: {
    webauthnAuthenticatorData: string
    webauthnClientDataJSON: string
  }) => browser.run("set_passkey_registration_passkey_webauthn_credential", credential)

  const invalid = "invalid_webauthn_authenticator_data"

  expect(
    await setCredential({
      webauthnAuthenticatorData: "",
      webauthnClientDataJSON: validCredential.webauthnClientDataJSON
    })
  ).toBe(invalid)

  expect(
    await setCredential(passkey.createCredential(challenge, { relyingPartyId: "evil.com" }))
  ).toBe(invalid)

  // The user not present, not verified, backed up without being eligible for it, and no credential.
  for (const flags of [0x44, 0x41, 0x55, 0x05]) {
    expect(await setCredential(passkey.createCredential(challenge, { flags }))).toBe(invalid)
  }

  const unsupportedKey = Buffer.from(validCredential.webauthnAuthenticatorData, "base64")

  unsupportedKey[75] = 0x25

  expect(
    await setCredential({
      webauthnAuthenticatorData: unsupportedKey.toString("base64"),
      webauthnClientDataJSON: validCredential.webauthnClientDataJSON
    })
  ).toBe("invalid_or_unsupported_public_key")

  expect(await setCredential(usedPasskey.createCredential(challenge))).toBe(
    "webauthn_credential_id_already_used"
  )
})

test("accepts only the strictest credential protection policy", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithEmailCode(app, browser)

  const setCredential = async (policy: number) =>
    browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, createPasskey(), {
        extensions: Buffer.concat([
          Buffer.from("a16b6372656450726f74656374", "hex"),
          Buffer.from([policy])
        ])
      })
    )

  expect(await setCredential(1)).toBe("invalid_webauthn_authenticator_data")
  expect(await setCredential(2)).toBe("invalid_webauthn_authenticator_data")
  expect(await setCredential(3)).toBe("ok")
})

test("allows 10 passkeys", async () => {
  const app = await createTestApp({ rateLimit: false })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)

  for (let index = 0; index < 10; index++) {
    await registerPasskey(app, browser)
  }

  expect(await app.auth.getUserPasskeyCount(userId)).toBe(10)
  expect(await browser.run("start_passkey_registration")).toBe("passkey_limit_reached")
})

test("the limit and the passkey are checked again when it is named", async () => {
  const app = await createTestApp({ rateLimit: false })
  const browser = app.openBrowser()
  const otherBrowser = app.openBrowser()
  await signUp(app, browser)
  await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
  const setName = "set_passkey_registration_passkey_name"

  const start = async (passkey = createPasskey()) => {
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    await expectOk(
      browser.run(
        "set_passkey_registration_passkey_webauthn_credential",
        await createPasskeyRegistrationCredential(app, browser, passkey)
      )
    )
  }

  const passkey = createPasskey()
  await start(passkey)
  await registerPasskey(app, otherBrowser, passkey)

  expect(await browser.run(setName, { passkeyName: "Laptop" })).toBe(
    "webauthn_credential_id_already_used"
  )

  await start()

  for (let index = 0; index < 9; index++) {
    await registerPasskey(app, otherBrowser)
  }

  expect(await browser.run(setName, { passkeyName: "Laptop" })).toBe("passkey_limit_reached")
  expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])
})

test("deletes a passkey", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const passkeyId = await registerPasskey(app, browser, createPasskey(), "Laptop")

  expect(await browser.run("start_passkey_deletion", { passkeyId: "other" })).toBe(
    "passkey_not_found"
  )

  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  expect(await browser.run("confirm_passkey_deletion")).toBe("identity_not_verified")
  await verifyIdentityWithEmailCode(app, browser)
  expect(await browser.run("confirm_passkey_deletion")).toBe("ok")

  expect(await app.auth.getUserPasskeys(userId)).toEqual([])
  expect([...browser.cookies.keys()]).toEqual(["__Host-auth_session_token"])

  expect(app.emails.at(-1)).toEqual({
    type: "sendPasskeyDeletedNotificationEmail",
    emailAddress,
    value: "Laptop"
  })
})

describe("WebAuthn validation hardening", () => {
  function buildRegistrationAuthData(cosePublicKey: Uint8Array, relyingPartyId = "example.com") {
    const rpIdHash = createHash("sha256").update(relyingPartyId).digest()
    const flags = Buffer.from([0x01 | 0x04 | 0x40, 0, 0, 0, 0])
    const aaguid = Buffer.alloc(16)
    const credId = Buffer.from("0123456789abcdef", "utf8")
    const credIdLen = Buffer.from([0, credId.length])
    return Buffer.concat([rpIdHash, flags, aaguid, credIdLen, cosePublicKey])
  }

  test("rejects invalid UTF-8 sequences in clientDataJSON (fatal TextDecoder)", async () => {
    const challenge = Buffer.alloc(32, 7)

    // Raw 0xff inside a JSON string would be silently replaced with U+FFFD by a non-fatal decoder.
    const prefix = Buffer.from(
      `{"type":"webauthn.create","challenge":"${challenge.toString("base64url")}","origin":"https://example.com","extra":"`
    )

    const suffix = Buffer.from('"}')
    const malformedClientData = Buffer.concat([prefix, Buffer.from([0xff]), suffix])

    expect(() => parseClientDataJSON(malformedClientData)).toThrow("failed to parse json object")

    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    const { passkeyRegistrationSession } =
      await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

    const passkey = createPasskey()
    const valid = passkey.createCredential(passkeyRegistrationSession.passkeyRegistrationChallenge!)

    const badClientData = Buffer.concat([
      Buffer.from(
        `{"type":"webauthn.create","challenge":"${Buffer.from(passkeyRegistrationSession.passkeyRegistrationChallenge!).toString("base64url")}","origin":"https://example.com","note":"`
      ),
      Buffer.from([0xc3, 0x28]),
      Buffer.from('"}')
    ])

    expect(
      await browser.run("set_passkey_registration_passkey_webauthn_credential", {
        webauthnAuthenticatorData: valid.webauthnAuthenticatorData,
        webauthnClientDataJSON: badClientData.toString("base64")
      })
    ).toBe("invalid_webauthn_client_data_json")
  })

  test("rejects Ed25519 small-order and non-canonical COSE public keys", async () => {
    const badEd25519HexKeys = [
      // All 10 small-order point encodings
      "0000000000000000000000000000000000000000000000000000000000000000",
      "0100000000000000000000000000000000000000000000000000000000000000",
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "0000000000000000000000000000000000000000000000000000000000000080",
      "0100000000000000000000000000000000000000000000000000000000000080",
      "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
      "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
      "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
      "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
      "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
      // Non-canonical y >= 2^255 - 19
      "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
    ]

    for (const hex of badEd25519HexKeys) {
      const cose = Buffer.concat([
        Buffer.from("a4010103272006215820", "hex"),
        Buffer.from(hex, "hex")
      ])

      expect(() => verifyCOSEPublicKey(cose), hex).toThrow("invalid public key")
    }

    // End-to-end passkey registration rejects an Ed25519 small-order key.
    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    const { passkeyRegistrationSession } =
      await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

    const valid = createPasskey({ algorithm: "EdDSA" }).createCredential(
      passkeyRegistrationSession.passkeyRegistrationChallenge!
    )

    const badCose = Buffer.concat([
      Buffer.from("a4010103272006215820", "hex"),
      Buffer.from(badEd25519HexKeys[0]!, "hex")
    ])

    expect(
      await browser.run("set_passkey_registration_passkey_webauthn_credential", {
        webauthnAuthenticatorData: buildRegistrationAuthData(badCose).toString("base64"),
        webauthnClientDataJSON: valid.webauthnClientDataJSON
      })
    ).toBe("invalid_or_unsupported_public_key")
  })

  test("rejects RS256 even modulus and ES256 off-curve COSE public keys", async () => {
    const rsaCred = createPasskey({ algorithm: "RS256" }).createCredential()
    const rsaAuthData = Buffer.from(rsaCred.webauthnAuthenticatorData, "base64")
    const validRsaCose = rsaAuthData.subarray(55 + 16)
    expect(verifyCOSEPublicKey(validRsaCose)).toBe(272)

    const evenRsaCose = Buffer.from(validRsaCose)
    // Clear LSB of modulus n (at offset 11 + 255 = 266) so n is even.
    evenRsaCose[266] = evenRsaCose[266]! & 0xfe
    expect(() => verifyCOSEPublicKey(evenRsaCose)).toThrow("invalid public key")

    // Off-curve ES256 (x = 1, y = 1 is not on P-256).
    const offCurveEs256 = Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.alloc(31),
      Buffer.from([1]),
      Buffer.from("225820", "hex"),
      Buffer.alloc(31),
      Buffer.from([1])
    ])

    expect(() => verifyCOSEPublicKey(offCurveEs256)).toThrow("invalid public key")

    const app = await createTestApp()
    const browser = app.openBrowser()
    await signUp(app, browser)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    const { passkeyRegistrationSession } =
      await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

    const valid = createPasskey().createCredential(
      passkeyRegistrationSession.passkeyRegistrationChallenge!
    )

    for (const badCose of [evenRsaCose, offCurveEs256]) {
      expect(
        await browser.run("set_passkey_registration_passkey_webauthn_credential", {
          webauthnAuthenticatorData: buildRegistrationAuthData(badCose).toString("base64"),
          webauthnClientDataJSON: valid.webauthnClientDataJSON
        })
      ).toBe("invalid_or_unsupported_public_key")
    }
  })

  test("rejects assertion with AT=1 flag and malformed credProtect extensions", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browser = app.openBrowser()
    const passkey = createPasskey()
    await signUp(app, browser, { passkey })

    // Malformed credProtect extension rejected during registration.
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)

    expect(
      await browser.run(
        "set_passkey_registration_passkey_webauthn_credential",
        await createPasskeyRegistrationCredential(app, browser, createPasskey(), {
          extensions: Buffer.from("a16b6372656450726f7465637404", "hex")
        })
      )
    ).toBe("invalid_webauthn_authenticator_data")

    // Passkey sign-in assertion with AT=1 (0x40) flag and attested credential data must be rejected.
    const visitor = app.openBrowser()
    const start = await visitor.sendAction("start_passkey_signin")
    expect(start.ok).toBe(true)
    const challenge = start.ok ? start.values.webauthnChallenge : ""
    const passkeySigninAttemptId = start.ok ? start.values.passkeySigninAttemptId : ""

    const credential = passkey.createCredential(challenge)
    const validSignature = passkey.sign(challenge)
    const attestedAuthData = Buffer.from(credential.webauthnAuthenticatorData, "base64")
    expect(parseAuthenticatorData(attestedAuthData).attestedCredentialDefined).toBe(true)

    expect(
      await visitor.run("verify_passkey_signin_webauthn_signature", {
        ...validSignature,
        passkeySigninAttemptId,
        webauthnAuthenticatorData: credential.webauthnAuthenticatorData
      })
    ).toBe("invalid_webauthn_authenticator_data")
  })

  test("enforces the 10-passkey limit under concurrent 10th/11th registrations", async () => {
    const app = await createTestApp({ rateLimit: false })
    const browserA = app.openBrowser()
    const userId = await signUp(app, browserA)

    for (let i = 0; i < 9; i++) {
      await registerPasskey(app, browserA)
    }

    const browserB = app.openBrowser()
    await expectOk(browserB.run("sign_in", { emailAddress, password }))

    for (const browser of [browserA, browserB]) {
      await expectOk(browser.run("start_passkey_registration"))
      await verifyIdentityWithEmailCode(app, browser)

      await expectOk(
        browser.run(
          "set_passkey_registration_passkey_webauthn_credential",
          await createPasskeyRegistrationCredential(app, browser, createPasskey())
        )
      )
    }

    const results = await Promise.all([
      browserA.run("set_passkey_registration_passkey_name", { passkeyName: "Tenth" }),
      browserB.run("set_passkey_registration_passkey_name", { passkeyName: "Eleventh" })
    ])

    expect(results.filter((result) => result === "ok")).toHaveLength(1)

    expect(
      results.every(
        (result) => result === "ok" || result === "conflict" || result === "passkey_limit_reached"
      )
    ).toBe(true)

    expect(await app.auth.getUserPasskeyCount(userId)).toBe(10)
  })
})
