import { describe, expect, test } from "vitest"
import type { VerifyingAction } from "../src/action_definitions"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  getSessionDeletionValues,
  hour,
  signIdentityVerification,
  signUp,
  type TestApp,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { createPasskey } from "./helpers/passkey"
import { setTwoFactorMethods } from "./helpers/two_factor"

interface Flow {
  action: VerifyingAction
  cookie: string
  start: (app: TestApp, browser: Browser) => Promise<string>
  cancel: (browser: Browser) => Promise<string>
}

const flows: Flow[] = [
  {
    action: "email_address_update",
    cookie: "__Host-email_address_update_session_token",
    start: (_, browser) => browser.run("start_email_address_update"),
    cancel: (browser) => browser.run("cancel_email_address_update")
  },
  {
    action: "passkey_registration",
    cookie: "__Host-passkey_registration_session_token",
    start: (_, browser) => browser.run("start_passkey_registration"),
    cancel: (browser) => browser.run("cancel_passkey_registration")
  },
  {
    action: "passkey_deletion",
    cookie: "__Host-passkey_deletion_session_token",
    async start(app, browser) {
      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      const [passkey] = await app.auth.getUserPasskeys(session.userId)
      return await browser.run("start_passkey_deletion", { passkeyId: passkey!.id })
    },
    cancel: (browser) => browser.run("cancel_passkey_deletion")
  },
  {
    action: "session_deletion",
    cookie: "__Host-session_deletion_session_token",
    start: (_, browser) => browser.run("start_session_deletion", { allOtherDevices: true }),
    cancel: (browser) => browser.run("cancel_session_deletion", getSessionDeletionValues(browser))
  },
  {
    action: "account_deletion",
    cookie: "__Host-account_deletion_session_token",
    start: (_, browser) => browser.run("start_account_deletion"),
    cancel: (browser) => browser.run("cancel_account_deletion")
  }
]

const identityCookie = "__Host-identity_verification_session_token"

async function setup() {
  const app = await createTestApp()
  const browser = app.openBrowser()
  const passkey = createPasskey()
  await signUp(app, browser, { passkey })
  return { app, browser, passkey }
}

describe.each(flows)("$action", ({ action, cookie, start, cancel }) => {
  test("starts an identity check, and can't be cancelled on its own before it", async () => {
    const { app, browser } = await setup()
    expect(await start(app, browser)).toBe("ok")
    expect(browser.cookies.has(identityCookie)).toBe(true)
    expect(browser.cookies.has(cookie)).toBe(true)
    expect(await cancel(browser)).toBe("identity_not_verified")
  })

  test("is verified with an email code", async () => {
    const { app, browser } = await setup()
    await expectOk(start(app, browser))

    expect(await browser.run("verify_identity_verification_email_code", { emailCode: "A" })).toBe(
      "email_code_not_issued"
    )

    await expectOk(browser.run("issue_identity_verification_email_code"))

    expect(await browser.run("verify_identity_verification_email_code", { emailCode: "A" })).toBe(
      "incorrect_email_code"
    )

    const result = await browser.sendAction("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })

    expect(result).toMatchObject({ ok: true, values: { verifiedAction: action } })
    expect(browser.cookies.has(identityCookie)).toBe(false)
    expect(await app.database.countOperations("identity_verification")).toBe(0)

    expect(await cancel(browser)).toBe("ok")
    expect(browser.cookies.has(cookie)).toBe(false)
    expect(await app.database.countOperations(action)).toBe(0)
  })

  test("is verified with a passkey", async () => {
    const { app, browser, passkey } = await setup()
    await expectOk(start(app, browser))
    const signature = await signIdentityVerification(app, browser, passkey)

    const result = await browser.sendAction(
      "verify_identity_verification_passkey_webauthn_signature",
      signature
    )

    expect(result).toMatchObject({ ok: true, values: { verifiedAction: action } })
    expect(await cancel(browser)).toBe("ok")
  })

  test("is cancelled with its identity check", async () => {
    const { app, browser } = await setup()
    await expectOk(start(app, browser))
    const result = await browser.sendAction("cancel_identity_verification")
    expect(result).toMatchObject({ ok: true, values: { cancelledAction: action } })
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await app.database.countOperations("identity_verification")).toBe(0)
    expect(await app.database.countOperations(action)).toBe(0)
  })

  test("ends after an hour", async () => {
    const { app, browser } = await setup()
    await expectOk(start(app, browser))
    await verifyIdentityWithEmailCode(app, browser)
    advanceTime(hour)
    expect(await cancel(browser)).toBe(`invalid_${cookie.replace("__Host-", "")}`)
    expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
  })

  test("belongs to one signed-in session", async () => {
    const { app, browser } = await setup()
    await expectOk(start(app, browser))
    await verifyIdentityWithEmailCode(app, browser)

    const otherBrowser = app.openBrowser()
    await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
    otherBrowser.cookies.set(cookie, browser.cookies.get(cookie)!)
    expect(await cancel(otherBrowser)).toBe("session_mismatch")
    expect([...otherBrowser.cookies.keys()]).toEqual(["__Host-session_token"])
    expect(await cancel(browser)).toBe("ok")
  })

  test("needs you to be signed in", async () => {
    const { app, browser } = await setup()
    await expectOk(start(app, browser))
    browser.cookies.delete("__Host-session_token")
    expect(await cancel(browser)).toBe("invalid_session_token")
    expect(browser.cookies.has(cookie)).toBe(false)
  })
})

test("an email code can be replaced or revoked", async () => {
  const { app, browser } = await setup()
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("issue_identity_verification_email_code"))
  const firstCode = app.lastCode("sendIdentityVerificationEmailCode")
  await expectOk(browser.run("issue_identity_verification_email_code"))

  expect(
    await browser.run("verify_identity_verification_email_code", { emailCode: firstCode })
  ).toBe("incorrect_email_code")

  await expectOk(browser.run("revoke_identity_verification_email_code"))

  expect(
    await browser.run("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })
  ).toBe("email_code_not_issued")

  expect(await browser.run("revoke_identity_verification_email_code")).toBe("email_code_not_issued")
})

test("refuses another account's passkey and a wrong signature", async () => {
  const { app, browser, passkey } = await setup()
  const otherPasskey = createPasskey()
  await signUp(app, app.openBrowser(), { emailAddress: "other@example.com", passkey: otherPasskey })
  await expectOk(browser.run("start_account_deletion"))
  const action = "verify_identity_verification_passkey_webauthn_signature"
  const otherSignature = await signIdentityVerification(app, browser, otherPasskey)
  expect(await browser.run(action, otherSignature)).toBe("user_mismatch")

  expect(
    await browser.run(action, await signIdentityVerification(app, browser, createPasskey()))
  ).toBe("passkey_not_found")

  expect(
    await browser.run(action, {
      ...otherSignature,
      webauthnCredentialId: passkey.credentialId,
      webauthnUserHandle: undefined
    })
  ).toBe("invalid_webauthn_signature")

  expect(await browser.run(action, passkey.sign(new Uint8Array(32)))).toBe(
    "invalid_webauthn_authenticator_data"
  )

  const signature = await signIdentityVerification(app, browser, passkey)

  expect(await browser.run(action, { ...signature, webauthnClientDataJSON: "" })).toBe(
    "invalid_webauthn_client_data_json"
  )

  expect(await browser.run("confirm_account_deletion")).toBe("identity_not_verified")
})

// Otherwise it would tell whether the other user has an email address or phone number.
test.each([
  {
    column: "email_address",
    method: "email_code",
    verify: (browser: Browser) =>
      browser.run("verify_identity_verification_email_code", { emailCode: "A" })
  },
  {
    column: "phone_number",
    method: "phone_code",
    verify: (browser: Browser) =>
      browser.run("verify_identity_verification_phone_code", { phoneCode: "000000" })
  }
] as const)("refuses another session, whatever its user's $column", async (values) => {
  const { column, method, verify } = values
  const app = await createTestApp({ phoneNumber: true, twoFactor: { methods: [method] } })
  const otherBrowser = app.openBrowser()
  const otherUserId = await signUp(app, otherBrowser, { emailAddress: "other@example.com" })
  await expectOk(otherBrowser.run("start_account_deletion"))
  const browser = app.openBrowser()
  await signUp(app, browser)

  for (const methods of [[], [method]]) {
    await setTwoFactorMethods(app, methods)

    for (const value of ["'+14155550123'", "NULL"]) {
      await app.database.query(`UPDATE user SET ${column} = ${value} WHERE id = '${otherUserId}'`)
      browser.cookies.set(identityCookie, otherBrowser.cookies.get(identityCookie)!)
      expect(await verify(browser)).toBe("session_mismatch")
      expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])
    }
  }

  expect(await app.database.countOperations("identity_verification")).toBe(1)
  // The session's own user still gets a conflict.
  expect(await verify(otherBrowser)).toBe("conflict")
})
