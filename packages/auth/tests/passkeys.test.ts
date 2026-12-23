import { expect, test } from "vitest"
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

    expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])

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
  expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])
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
  expect([...browser.cookies.keys()]).toEqual(["auth_session_token"])

  expect(app.emails.at(-1)).toEqual({
    type: "sendPasskeyDeletedNotificationEmail",
    emailAddress,
    value: "Laptop"
  })
})
