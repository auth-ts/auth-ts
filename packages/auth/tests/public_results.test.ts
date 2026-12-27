import { expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  createSignupPasskeyCredential,
  createTestApp,
  expectOk,
  openCallback,
  password,
  signUp,
  startApplicationAction,
  startOAuthAccountConnection,
  startOAuthSignin,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress
} from "./helpers/app"
import { createPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"

// Check the object itself as well as what would go into JSON. An undefined property still counts.
function expectFields(result: object, ...keys: string[]) {
  expect(Object.getOwnPropertyNames(result).sort()).toEqual(keys.sort())
  expect(Object.keys(JSON.parse(JSON.stringify(result))).sort()).toEqual(keys)
}

test("a server gets the original token and a session it can use to create a JWT", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, emailAddress)
  const response = await browser.sendAction("set_signup_password", { password })
  expect(response).toMatchObject({ ok: true, values: {} })
  expectFields(response, "ok", "requestId", "values")
  if (!response.ok) throw new Error(response.errorCode)
  expectFields(response.values)

  const result = await app.auth.validateRequestSessionToken(browser.openPage())
  expectFields(result, "session", "sessionToken")
  expect(result.sessionToken).toBe(browser.cookies.get("__Host-session_token"))
  const { session } = result

  expectFields(
    session,
    "id",
    "userId",
    "createdAt",
    "updatedAt",
    "expiresAt",
    "ipAddress",
    "ipCountry",
    "userAgent"
  )

  const user = await app.auth.getUser(session.userId)

  expectFields(
    user,
    "id",
    "emailAddress",
    "phoneNumber",
    "username",
    "displayUsername",
    "name",
    "picture",
    "hasPassword",
    "passkeyOnly",
    "twoFactorEnabled",
    "createdAt",
    "updatedAt"
  )

  expect(user).toMatchObject({ emailAddress, hasPassword: true })

  const options = {
    key: "a session jwt secret with 32 characters",
    issuer: "https://example.com",
    audience: "service"
  }

  const jwt = await app.auth.createSessionJWT(session, options)

  expect(await app.auth.validateSessionJWT(jwt, options)).toMatchObject({
    id: session.id,
    userId: user.id
  })

  const [listed] = await app.auth.getUserSessions(user.id)

  expectFields(
    listed!,
    "id",
    "createdAt",
    "updatedAt",
    "expiresAt",
    "ipAddress",
    "ipCountry",
    "userAgent"
  )

  const [device] = await app.auth.getDeviceSessions(browser.openPage())

  expectFields(
    device!,
    "id",
    "userId",
    "emailAddress",
    "phoneNumber",
    "displayUsername",
    "name",
    "picture",
    "current"
  )
})

test("WebAuthn registration can resume with its challenge and IDs, and saved passkeys return metadata", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser()
  await verifySignupEmailAddress(app, browser, emailAddress)
  const key = createPasskey()

  await expectOk(
    browser.run(
      "set_signup_passkey_webauthn_credential",
      await createSignupPasskeyCredential(app, browser, key)
    )
  )

  const { signupSession, signupSessionToken } = await app.auth.validateRequestSignupSessionToken(
    browser.openPage()
  )

  expect(signupSessionToken).toBe(browser.cookies.get("__Host-signup_session_token"))

  expectFields(
    signupSession,
    "id",
    "targetUserId",
    "createdAt",
    "emailAddress",
    "emailAddressVerified",
    "phoneNumber",
    "phoneNumberVerified",
    "passkeyRegistrationChallenge",
    "passkeyWebauthnCredentialId",
    "passkeyWebauthnAuthenticatorId"
  )

  expect(Buffer.from(signupSession.passkeyWebauthnCredentialId!).toString("base64")).toBe(
    key.credentialId
  )

  expect(signupSession.passkeyWebauthnAuthenticatorId).toBeInstanceOf(Uint8Array)
  await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "Home" }))
  const [passkey] = await app.auth.getUserPasskeys(signupSession.targetUserId)
  expectFields(passkey!, "id", "userId", "name", "createdAt")
  expect(await app.auth.getPasskey(passkey!.id)).toStrictEqual(passkey)

  expect(await browser.sendAction("get_webauthn_credential_ids")).toMatchObject({
    ok: true,
    values: { webauthnCredentialIds: [key.credentialId] }
  })
})

test("the app can choose a verification page without reading a code hash", async () => {
  const app = await createTestApp({
    applicationActions: ["export_data"],
    phoneNumber: true,
    twoFactor: { methods: ["email_code", "phone_code"] }
  })

  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const phoneNumber = "+14155550123"
  await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}' WHERE id = '${userId}'`)
  await startApplicationAction(app, browser, "a")

  const { applicationActionSession } = await app.auth.validateRequestApplicationActionSessionToken(
    browser.openPage()
  )

  expectFields(
    applicationActionSession,
    "id",
    "sessionId",
    "action",
    "operationId",
    "identityVerified",
    "createdAt"
  )

  const readIdentity = async () =>
    (await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage()))
      .identityVerificationSession

  expect(await readIdentity()).toMatchObject({ emailCodeSent: false, phoneCodeSent: false })
  await expectOk(browser.run("issue_identity_verification_phone_code"))
  const identity = await readIdentity()

  expectFields(
    identity,
    "id",
    "sessionId",
    "verifyingAction",
    "verifyingActionId",
    "passkeyVerificationChallenge",
    "userPasswordVerified",
    "twoFactorMethods",
    "emailCodeSent",
    "phoneCodeSent",
    "createdAt"
  )

  expect(identity).toMatchObject({ emailCodeSent: false, phoneCodeSent: true })

  await expectOk(
    browser.run("verify_identity_verification_phone_code", {
      phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
    })
  )

  await app.auth.completeApplicationAction(browser.submitPage(), {
    action: "export_data",
    operationId: "a"
  })

  await expectOk(browser.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  await expectOk(browser.run("issue_two_factor_registration_email_code"))

  const { twoFactorRegistrationSession } =
    await app.auth.validateRequestTwoFactorRegistrationSessionToken(browser.openPage())

  expectFields(
    twoFactorRegistrationSession,
    "id",
    "sessionId",
    "identityVerified",
    "createdAt",
    "totpKeyIssued",
    "emailCodeSent",
    "phoneCodeSent"
  )

  expect(twoFactorRegistrationSession.emailCodeSent).toBe(true)

  await expectOk(
    browser.run("verify_two_factor_registration_email_code", {
      emailCode: app.lastCode("sendTwoFactorEmailCode")
    })
  )

  const visitor = app.openBrowser()
  expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
  await expectOk(visitor.run("issue_two_factor_verification_email_code"))

  const { twoFactorVerificationSession } =
    await app.auth.validateRequestTwoFactorVerificationSessionToken(visitor.openPage())

  expectFields(
    twoFactorVerificationSession,
    "id",
    "userId",
    "verifyingAction",
    "passwordResetSessionId",
    "twoFactorMethods",
    "recoveryCodeRequired",
    "emailCodeSent",
    "phoneCodeSent",
    "createdAt"
  )

  expect(twoFactorVerificationSession).toMatchObject({ emailCodeSent: true, phoneCodeSent: false })

  for (const identifier of [{ emailAddress }, { phoneNumber }]) {
    const reset = app.openBrowser()
    await expectOk(reset.run("start_password_reset", identifier))

    const { passwordResetSession } = await app.auth.validateRequestPasswordResetToken(
      reset.openPage()
    )

    expectFields(
      passwordResetSession,
      "id",
      "userId",
      "startedWithUsername",
      "identityVerified",
      "twoFactorVerified",
      "createdAt",
      "emailCodeSent",
      "phoneCodeSent"
    )

    expect(passwordResetSession).toMatchObject({
      emailCodeSent: "emailAddress" in identifier,
      phoneCodeSent: "phoneNumber" in identifier
    })
  }
})

test("OAuth callbacks keep their state and verifier and token access stays explicit", async () => {
  const app = await createTestApp({ methods: allMethodsWithOAuth })
  const browser = app.openBrowser()
  const userId = await signUp(app, browser)
  const connection = await startOAuthAccountConnection(app, browser)

  const { oauthAccountConnectionSession } =
    await app.auth.validateRequestOAuthAccountConnectionSessionToken(browser.openPage())

  expectFields(
    oauthAccountConnectionSession,
    "id",
    "sessionId",
    "identityVerified",
    "provider",
    "redirectURL",
    "errorURL",
    "createdAt"
  )

  await expectOk(openCallback(browser, app.provider.authorize(connection)))
  const [account] = await app.auth.getUserOAuthAccounts(userId)
  expectFields(account!, "id", "userId", "provider", "providerUserId", "label", "createdAt")
  expect(await app.auth.getOAuthAccount(account!.id)).toStrictEqual(account)
  expect(await app.auth.getOAuthAccessToken(account!.id)).toBe("access-token-1")

  const visitor = app.openBrowser()
  const signin = await startOAuthSignin(visitor)

  const { oauthSigninSession } = await app.auth.validateRequestOAuthSigninSessionToken(
    visitor.openPage()
  )

  expectFields(oauthSigninSession, "id", "provider", "redirectURL", "errorURL", "createdAt")
  await expectOk(openCallback(visitor, app.provider.authorize(signin)))
})
