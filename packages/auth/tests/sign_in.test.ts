import { expect, test } from "vitest"
import { advanceTime, createTestApp, expectOk, hour, password, signUp } from "./helpers/app"
import { createPasskey, type PasskeyAlgorithm } from "./helpers/passkey"

const emailAddress = "user@example.com"

test("signs in with a password", async () => {
  const app = await createTestApp()
  const userId = await signUp(app, app.openBrowser())
  const browser = app.openBrowser()
  expect(await browser.run("sign_in", { emailAddress, password })).toBe("ok")

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(session.userId).toBe(userId)
  expect(app.emails.at(-1)).toEqual({ type: "sendSignedInNotificationEmail", emailAddress })
})

test("returns an error code when a password sign-in fails", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  const browser = app.openBrowser()

  expect(await browser.run("sign_in", { emailAddress: "user", password })).toBe(
    "invalid_email_address"
  )

  expect(await browser.run("sign_in", { emailAddress: "nobody@example.com", password })).toBe(
    "user_not_found"
  )

  expect(await browser.run("sign_in", { emailAddress, password: "wrong password" })).toBe(
    "incorrect_password"
  )

  expect(await browser.run("sign_in", { emailAddress, password: "" })).toBe("incorrect_password")
  expect(browser.cookies.size).toBe(0)
})

test("signs in with an email code", async () => {
  const app = await createTestApp()
  const userId = await signUp(app, app.openBrowser())
  const browser = app.openBrowser()
  expect(await browser.run("start_email_code_signin", { emailAddress })).toBe("ok")

  const emailCode = app.lastCode("sendSigninEmailCode")
  expect(emailCode).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)

  const { emailCodeSigninSession } = await app.auth.validateRequestEmailCodeSigninSessionToken(
    browser.openPage()
  )

  expect(await app.auth.getEmailCodeSigninSessionUserEmailAddress(emailCodeSigninSession.id)).toBe(
    emailAddress
  )

  expect(await browser.run("verify_email_code_signin_email_code", { emailCode: "AAAAAAAA" })).toBe(
    "incorrect_email_code"
  )

  expect(await browser.run("verify_email_code_signin_email_code", { emailCode })).toBe("ok")
  expect([...browser.cookies.keys()]).toEqual(["__Host-session_token"])

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(session.userId).toBe(userId)
  expect(app.emails.at(-1)).toEqual({ type: "sendSignedInNotificationEmail", emailAddress })
})

test("returns an error code when an email code sign-in can't start", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()

  expect(await browser.run("start_email_code_signin", { emailAddress: "user" })).toBe(
    "invalid_email_address"
  )

  expect(await browser.run("start_email_code_signin", { emailAddress })).toBe("user_not_found")
})

test("an email code only works in the browser that asked for it, once, for an hour", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  const browser = app.openBrowser()
  const otherBrowser = app.openBrowser()
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  const emailCode = app.lastCode("sendSigninEmailCode")

  await expectOk(otherBrowser.run("start_email_code_signin", { emailAddress }))

  expect(await otherBrowser.run("verify_email_code_signin_email_code", { emailCode })).toBe(
    "incorrect_email_code"
  )

  const signinCookies = new Map(browser.cookies)
  await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
  signinCookies.forEach((value, name) => browser.cookies.set(name, value))

  expect(await browser.run("verify_email_code_signin_email_code", { emailCode })).toBe(
    "invalid_email_code_signin_session_token"
  )

  advanceTime(hour)

  expect(
    await otherBrowser.run("verify_email_code_signin_email_code", {
      emailCode: app.lastCode("sendSigninEmailCode")
    })
  ).toBe("invalid_email_code_signin_session_token")
})

test("cancels an email code sign-in", async () => {
  const app = await createTestApp()
  await signUp(app, app.openBrowser())
  const browser = app.openBrowser()
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("cancel_email_code_signin"))
  expect(browser.cookies.size).toBe(0)
  expect(await app.database.countOperations("email_code_signin")).toBe(0)
})

test.each<PasskeyAlgorithm>(["ES256", "EdDSA", "RS256"])(
  "signs in with an %s passkey",
  async (algorithm) => {
    const app = await createTestApp()
    const passkey = createPasskey({ algorithm })
    const userId = await signUp(app, app.openBrowser(), { passkey })

    const browser = app.openBrowser()
    const result = await browser.sendAction("start_passkey_signin")

    if (!result.ok) {
      throw new Error(result.errorCode)
    }

    const { passkeySigninAttemptId, webauthnChallenge } = result.values
    const signature = passkey.sign(webauthnChallenge)

    expect(
      await browser.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId,
        ...signature
      })
    ).toBe("ok")

    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    expect(session.userId).toBe(userId)
    expect(app.emails.at(-1)).toEqual({ type: "sendSignedInNotificationEmail", emailAddress })

    expect(
      await browser.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId,
        ...signature
      })
    ).toBe("passkey_signin_attempt_not_found")
  }
)

test("refuses a passkey signature that isn't valid", async () => {
  const app = await createTestApp()
  const passkey = createPasskey()
  await signUp(app, app.openBrowser(), { passkey })
  const browser = app.openBrowser()
  const { id: passkeySigninAttemptId, challenge } = await app.auth.createPasskeySigninAttempt()

  const verify = (signature: ReturnType<typeof passkey.sign>) =>
    browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId,
      ...signature
    })

  const otherPasskey = createPasskey()
  otherPasskey.createCredential(challenge, { userHandle: "other" })
  expect(await verify(otherPasskey.sign(challenge))).toBe("passkey_not_found")

  expect(
    await verify({
      ...passkey.sign(challenge),
      webauthnSignature: otherPasskey.sign(challenge).webauthnSignature
    })
  ).toBe("invalid_webauthn_signature")

  expect(await verify(passkey.sign(challenge, { relyingPartyId: "evil.com" }))).toBe(
    "invalid_webauthn_authenticator_data"
  )

  // The user not present, not verified, and backed up without being eligible for it.
  for (const flags of [0x04, 0x01, 0x15]) {
    expect(await verify(passkey.sign(challenge, { flags }))).toBe(
      "invalid_webauthn_authenticator_data"
    )
  }

  for (const clientData of [
    { type: "webauthn.create" },
    { origin: "https://evil.com" },
    { challenge: "AAAA" },
    { crossOrigin: true }
  ]) {
    expect(await verify(passkey.sign(challenge, { clientData }))).toBe(
      "invalid_webauthn_authenticator_data"
    )
  }

  expect(await verify({ ...passkey.sign(challenge), webauthnClientDataJSON: "" })).toBe(
    "invalid_webauthn_client_data_json"
  )

  expect(await verify(passkey.sign(challenge))).toBe("ok")
})

test("an ID that someone can guess isn't enough to use another passkey sign-in", async () => {
  let count = 0
  const app = await createTestApp({ id: { verification: () => String((count += 1)) } })
  const passkey = createPasskey()
  await signUp(app, app.openBrowser(), { passkey })
  const attempt = await app.auth.createPasskeySigninAttempt()
  const own = await app.auth.createPasskeySigninAttempt()
  const [id, secret] = attempt.id.split(".")
  expect(id).toBe(String(count - 1))
  const visitor = app.openBrowser()

  for (const passkeySigninAttemptId of [
    id!,
    `${id}.`,
    `${id}.${own.id.split(".")[1]}`,
    `${count}.${secret}`,
    `${count + 1}.${secret}`
  ]) {
    expect(await visitor.run("cancel_passkey_signin", { passkeySigninAttemptId })).toBe(
      "passkey_signin_attempt_not_found"
    )

    expect(
      await visitor.run("verify_passkey_signin_webauthn_signature", {
        passkeySigninAttemptId,
        ...passkey.sign(attempt.challenge)
      })
    ).toBe("passkey_signin_attempt_not_found")
  }

  // The secret is never in the logs.
  await expectOk(visitor.run("start_passkey_signin"))
  expect(JSON.stringify(app.logs)).not.toContain(secret)

  expect(
    await app.openBrowser().run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: attempt.id,
      ...passkey.sign(attempt.challenge)
    })
  ).toBe("ok")

  expect(JSON.stringify(app.logs)).not.toContain(secret)
})

test("a passkey sign-in can be cancelled and ends after an hour", async () => {
  const app = await createTestApp()
  const passkey = createPasskey()
  await signUp(app, app.openBrowser(), { passkey })
  const browser = app.openBrowser()
  const cancelled = await app.auth.createPasskeySigninAttempt()

  await expectOk(browser.run("cancel_passkey_signin", { passkeySigninAttemptId: cancelled.id }))

  expect(await browser.run("cancel_passkey_signin", { passkeySigninAttemptId: cancelled.id })).toBe(
    "passkey_signin_attempt_not_found"
  )

  const expired = await app.auth.createPasskeySigninAttempt()
  advanceTime(hour)

  expect(
    await browser.run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: expired.id,
      ...passkey.sign(expired.challenge)
    })
  ).toBe("passkey_signin_attempt_not_found")
})

test("signs out", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await signUp(app, browser)
  const cookies = new Map(browser.cookies)
  expect(await browser.run("sign_out")).toBe("ok")
  expect(browser.cookies.size).toBe(0)

  cookies.forEach((value, name) => browser.cookies.set(name, value))
  expect(await browser.run("sign_out")).toBe("invalid_session_token")
})

test("signs out of all devices", async () => {
  const app = await createTestApp()
  const laptop = app.openBrowser()
  const phone = app.openBrowser()
  const otherUser = app.openBrowser()
  await signUp(app, laptop)
  await expectOk(phone.run("sign_in", { emailAddress, password }))
  await signUp(app, otherUser, { emailAddress: "other@example.com" })

  expect(await phone.run("sign_out_all_devices")).toBe("ok")
  expect(await laptop.run("sign_out")).toBe("invalid_session_token")
  expect(await otherUser.run("sign_out")).toBe("ok")
})
