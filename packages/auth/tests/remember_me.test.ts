import { afterEach, describe, expect, test, vi } from "vitest"
import { InvalidAuthSessionTokenError, type SetCookie } from "../src/index"
import {
  advanceTime,
  applyResponse,
  createSignupPasskeyCredential,
  type Browser,
  copyBrowser,
  createTestApp,
  day,
  expectOk,
  generateRecoveryCodes,
  getAuthSessionId,
  getUserId,
  hour,
  minute,
  newPassword,
  oauthURLs,
  openCallback,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signUp,
  startOAuthAccountConnection,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { createPasskey, type TestPasskey } from "./helpers/passkey"
import { verifySecondStep, verifyTwoFactorRegistration } from "./helpers/two_factor"

const first = "user@example.com"
const second = "second@example.com"
const phoneNumber = "+14155550123"
const mainCookie = "__Host-auth_session_token"
const renewedCookie = "__Host-auth_session_token_renewed"
const temporaryCookie = "__Host-auth_session_token_temporary"
const notRememberedCookie = "__Host-auth_session_token_not_remembered"
const authMaxAge = 400 * 24 * 60 * 60
const flowMaxAge = 24 * 60 * 60
const switching: TestAppOptions = { session: { accountSwitching: true } }

let app: TestApp

afterEach(() => app.database.close())

type Input = { rememberMe?: boolean }

const choices: [name: string, input: Input, persistent: boolean][] = [
  ["false", { rememberMe: false }, false],
  ["true", { rememberMe: true }, true],
  ["nothing", {}, true]
]

async function setup(options: TestAppOptions = {}): Promise<Browser> {
  app = await createTestApp({
    methods: ["password", "passkey", "signinCode", "oauth"],
    phoneNumber: true,
    username: true,
    rateLimit: false,
    twoFactor: { methods: ["email_code", "phone_code", "totp"], allowRememberDevice: true },
    ...options
  })

  const browser = app.openBrowser()
  await signUp(app, browser, { emailAddress: first })
  return browser
}

const signIn = (browser: Browser, input: Input = {}, emailAddress = first) =>
  browser.run("sign_in", { emailAddress, password, ...input })

const getAccounts = async (browser: Browser) =>
  (await app.auth.getDeviceAuthSessions(browser.openPage())).map(
    ({ emailAddress, current }) => `${current ? "*" : ""}${emailAddress}`
  )

// The cookies that were set, not the ones that were deleted.
function getSetCookies(browser: Browser): string[] {
  return browser.setCookies.filter((cookie) => !/^[^=]+=;/.test(cookie))
}

function getAttributes(browser: Browser, name: string): string[] | undefined {
  const cookie = getSetCookies(browser).find((cookie) => cookie.startsWith(`${name}=`))
  return cookie?.split("; ").slice(1)
}

const createAttributes = (maxAge: number | null) => [
  ...(maxAge === null ? [] : [`Max-Age=${maxAge}`]),
  "HttpOnly",
  "SameSite=Lax",
  "Path=/",
  "Secure"
]

function expectCookie(browser: Browser, name: string, maxAge: number | null): void {
  expect(getAttributes(browser, name)).toEqual(createAttributes(maxAge))
}

const activeCookies = [mainCookie, renewedCookie, temporaryCookie, notRememberedCookie]

function expectActiveCookies(browser: Browser, persistent: boolean): void {
  const expected = persistent ? [mainCookie] : [temporaryCookie, notRememberedCookie]
  expect(activeCookies.filter((name) => browser.cookies.has(name))).toEqual(expected)
}

function expectActiveCookiesSet(browser: Browser, persistent: boolean): void {
  expectActiveCookies(browser, persistent)
  expectCookie(browser, persistent ? mainCookie : temporaryCookie, persistent ? authMaxAge : null)

  if (!persistent) {
    expectCookie(browser, notRememberedCookie, authMaxAge)
  }
}

async function expectSignedIn(browser: Browser, persistent: boolean): Promise<void> {
  expectActiveCookiesSet(browser, persistent)
  expect(browser.cookies.size).toBe(persistent ? 1 : 2)
  await getUserId(app, browser)
  browser.close()
  expect([...browser.cookies.keys()]).toEqual([persistent ? mainCookie : notRememberedCookie])
}

function applySetCookie(browser: Browser, setCookie: { mock: { calls: Parameters<SetCookie>[] } }) {
  const headers = new Headers()

  for (const [name, value, { maxAge }] of setCookie.mock.calls) {
    const cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAge}; HttpOnly`
    headers.append("Set-Cookie", cookie)
  }

  browser.saveCookies(headers)
}

async function signInWithPasskey(browser: Browser, passkey: TestPasskey, input: Input) {
  const result = await browser.sendAction("start_passkey_signin")

  if (!result.ok) {
    throw new Error(result.errorCode)
  }

  const { passkeySigninAttemptId, webauthnChallenge } = result.values

  return await browser.run("verify_passkey_signin_webauthn_signature", {
    passkeySigninAttemptId,
    ...passkey.sign(Buffer.from(webauthnChallenge, "base64")),
    ...input
  })
}

async function startOAuthSignin(browser: Browser, input: Input): Promise<string> {
  const result = await browser.sendAction("start_oauth_signin", {
    provider: "acme",
    ...oauthURLs,
    ...input
  })

  if (!result.ok) {
    throw new Error(result.errorCode)
  }

  return result.values.authorizationURL
}

async function registerTwoFactor(browser: Browser) {
  await expectOk(browser.run("start_two_factor_registration"))
  await verifyIdentityWithEmailCode(app, browser)
  const account = await verifyTwoFactorRegistration(app, browser, "email_code")
  advanceTime(minute)
  return account
}

const getEndedCookies = (persistent: boolean) =>
  (persistent ? [mainCookie] : [mainCookie, temporaryCookie]).map(
    (name) => `${name}=; ${createAttributes(0).join("; ")}`
  )

describe.each(choices)("rememberMe: %s", (_, input, persistent) => {
  test("signing in with a password", async () => {
    const owner = await setup()
    const userId = await getUserId(app, owner)
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await expectOk(owner.run("set_username", { username: "davey" }))

    for (const identifier of [{ emailAddress: first }, { phoneNumber }, { username: "davey" }]) {
      const browser = app.openBrowser()
      await expectOk(browser.run("sign_in", { ...identifier, password, ...input }))
      expect(await getUserId(app, browser)).toBe(userId)
      await expectSignedIn(browser, persistent)
    }
  })

  test("signing in with an emailed code", async () => {
    await setup()
    const browser = app.openBrowser()
    await expectOk(browser.run("start_email_code_signin", { emailAddress: first, ...input }))
    expectCookie(browser, "__Host-email_code_signin_session_token", persistent ? flowMaxAge : null)

    expect(await browser.run("verify_email_code_signin_email_code", { emailCode: "WRONG" })).toBe(
      "incorrect_email_code"
    )

    const emailCode = app.lastCode("sendSigninEmailCode")
    await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
    await expectSignedIn(browser, persistent)
  })

  test("signing in with a texted code", async () => {
    await setup()
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    const browser = app.openBrowser()
    await expectOk(browser.run("start_phone_code_signin", { phoneNumber, ...input }))
    expectCookie(browser, "__Host-phone_code_signin_session_token", persistent ? flowMaxAge : null)
    const phoneCode = app.lastCode("sendSigninPhoneCode")
    await expectOk(browser.run("verify_phone_code_signin_phone_code", { phoneCode }))
    await expectSignedIn(browser, persistent)
  })

  test("signing in with a passkey", async () => {
    const owner = await setup()
    const passkey = createPasskey()
    await registerPasskey(app, owner, passkey)
    const browser = app.openBrowser()
    await expectOk(signInWithPasskey(browser, passkey, input))
    await expectSignedIn(browser, persistent)
  })

  test("signing in and signing up with a provider", async () => {
    await setup()

    for (const [id, emailAddress] of [
      ["1", first],
      ["1", first],
      ["2", "new@example.com"]
    ] as const) {
      const browser = app.openBrowser()
      const authorizationURL = await startOAuthSignin(browser, input)
      expectCookie(browser, "__Host-oauth_signin_session_token", persistent ? flowMaxAge : null)
      expect(authorizationURL).not.toContain("rememberMe")
      const callbackURL = app.provider.authorize(authorizationURL, { id, emailAddress })
      expect(await openCallback(browser, callbackURL)).toBe("ok")
      await expectSignedIn(browser, persistent)
    }
  })

  test.each(["email_code", "phone_code", "totp", "recovery_code"] as const)(
    "signing in with a second step: %s",
    async (method) => {
      const owner = await setup()
      await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
      await expectOk(owner.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, owner)

      const { recoveryCodes, totpKey } = await verifyTwoFactorRegistration(
        app,
        owner,
        method === "recovery_code" ? "totp" : method
      )

      advanceTime(minute)
      const browser = app.openBrowser()
      expect(await signIn(browser, input)).toBe("two_factor_required")
      const flowCookie = "__Host-two_factor_verification_session_token"
      expectCookie(browser, flowCookie, persistent ? flowMaxAge : null)

      await expectOk(
        method === "recovery_code"
          ? browser.run("verify_two_factor_verification_recovery_code", {
              recoveryCode: recoveryCodes![0]!
            })
          : verifySecondStep(app, browser, method, totpKey)
      )

      await expectSignedIn(browser, persistent)
    }
  )

  test("signing up", async () => {
    await setup()
    const passkey = createPasskey()

    for (const [identifier, finish] of [
      [{ emailAddress: "a@example.com" }, "password"],
      [{ emailAddress: "b@example.com" }, "passkey"],
      [{ phoneNumber }, "neither"]
    ] as const) {
      const browser = app.openBrowser()
      await expectOk(browser.run("start_signup", { ...identifier, ...input }))
      expectCookie(browser, "__Host-signup_session_token", persistent ? flowMaxAge : null)

      await expectOk(
        "phoneNumber" in identifier
          ? browser.run("verify_signup_phone_number_verification_code", {
              verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
            })
          : browser.run("verify_signup_email_address_verification_code", {
              verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
            })
      )

      if (finish === "password") {
        await expectOk(browser.run("set_signup_password", { password }))
      } else if (finish === "passkey") {
        const credential = await createSignupPasskeyCredential(app, browser, passkey)
        await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))
        await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "My passkey" }))
      } else {
        await expectOk(browser.run("complete_signup_without_passkey_registration"))
      }

      await expectSignedIn(browser, persistent)
    }
  })

  test("resetting a password", async () => {
    const owner = await setup()
    await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
    await expectOk(owner.run("set_username", { username: "davey" }))

    for (const identifier of [{ emailAddress: first }, { phoneNumber }, { username: "davey" }]) {
      const browser = app.openBrowser()
      await expectOk(browser.run("start_password_reset", { ...identifier, ...input }))
      expectCookie(browser, "__Host-password_reset_session_token", persistent ? flowMaxAge : null)

      await expectOk(
        "phoneNumber" in identifier
          ? browser.run("verify_password_reset_phone_code", {
              phoneCode: app.lastCode("sendPasswordResetPhoneCode")
            })
          : browser.run("verify_password_reset_email_code", {
              emailCode: app.lastCode("sendPasswordResetEmailCodeEmail")
            })
      )

      await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
      await expectSignedIn(browser, persistent)
    }
  })

  test("resetting a password with a second step", async () => {
    const owner = await setup()
    await expectOk(owner.run("start_two_factor_registration"))
    await verifyIdentityWithEmailCode(app, owner)
    const { totpKey } = await verifyTwoFactorRegistration(app, owner, "totp")
    advanceTime(minute)
    const browser = app.openBrowser()
    await expectOk(browser.run("start_password_reset", { emailAddress: first, ...input }))
    const emailCode = app.lastCode("sendPasswordResetEmailCodeEmail")

    expect(await browser.run("verify_password_reset_email_code", { emailCode })).toBe(
      "two_factor_required"
    )

    const flowCookie = "__Host-two_factor_verification_session_token"
    expectCookie(browser, flowCookie, persistent ? flowMaxAge : null)
    await expectOk(verifySecondStep(app, browser, "totp", totpKey))
    await expectOk(browser.run("set_password_reset_new_password", { newPassword }))
    await expectSignedIn(browser, persistent)
  })

  test("recovering an account", async () => {
    const owner = await setup({ allowPasskeyOnly: true })
    await registerPasskey(app, owner, createPasskey())
    const [recoveryCode] = await generateRecoveryCodes(app, owner)
    await app.database.query("UPDATE user SET passkey_only = TRUE")
    const browser = app.openBrowser()

    await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCode!, ...input }))

    expectCookie(browser, "__Host-account_recovery_session_token", persistent ? flowMaxAge : null)
    await registerAccountRecoveryPasskey(app, browser, createPasskey())
    await expectOk(browser.run("set_account_recovery_passkey_name", { passkeyName: "New" }))
    await expectSignedIn(browser, persistent)
  })

  test("doesn't change how long the session lasts", async () => {
    await setup()
    const browser = app.openBrowser()
    await expectOk(signIn(browser, input))
    const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(authSession.expiresAt.getTime() - authSession.createdAt.getTime()).toBe(7 * day)
    advanceTime(7 * day)

    await expect(app.auth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
      InvalidAuthSessionTokenError
    )
  })

  test("an action that extends the session keeps the choice", async () => {
    await setup()
    const browser = app.openBrowser()
    await expectOk(signIn(browser, input))
    const cookies = new Map(browser.cookies)

    for (let i = 0; i < 3; i++) {
      advanceTime(4 * day)
      await expectOk(browser.run("get_webauthn_credential_ids"))
      expect(browser.setCookies).toHaveLength(persistent ? 1 : 0)

      if (persistent) {
        expectCookie(browser, mainCookie, authMaxAge)
      }

      expect(browser.cookies).toEqual(cookies)
    }

    browser.close()
    expect(browser.cookies.has(mainCookie)).toBe(persistent)
  })

  test("a page that extends the session keeps the choice", async () => {
    const setCookie = vi.fn<SetCookie>()
    await setup({ setCookie })
    const browser = app.openBrowser()
    await expectOk(signIn(browser, input))

    const options = {
      maxAge: authMaxAge,
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      domain: undefined,
      secure: true
    }

    for (let i = 0; i < 3; i++) {
      advanceTime(4 * day)
      setCookie.mockClear()
      await app.auth.validateRequestAuthSessionToken(browser.openPage())

      // A cookie that ends with the browser never has to be sent again.
      expect(setCookie.mock.calls).toStrictEqual(
        persistent ? [[mainCookie, browser.cookies.get(mainCookie), options]] : []
      )
    }
  })

  test("signing out deletes the cookie", async () => {
    await setup()
    const browser = app.openBrowser()
    await expectOk(signIn(browser, input))
    await expectOk(browser.run("sign_out"))

    expect(browser.setCookies).toEqual(getEndedCookies(persistent))

    expect(await app.database.count("session")).toBe(1)
  })

  test("a session that has ended deletes the cookie", async () => {
    const owner = await setup()
    const browser = app.openBrowser()
    await expectOk(signIn(browser, input))
    await app.auth.deleteUserAuthSessions(await getUserId(app, owner))
    expect(await browser.run("get_webauthn_credential_ids")).toBe("invalid_auth_session_token")
    expect(browser.setCookies).toEqual(getEndedCookies(persistent))
  })
})

test("each sign-in has its own choice", async () => {
  await setup()
  const browser = app.openBrowser()

  for (const [, input, persistent] of [...choices, ...choices]) {
    await expectOk(signIn(browser, input))
    expectActiveCookiesSet(browser, persistent)
  }

  await expectOk(browser.run("start_email_code_signin", { emailAddress: first, rememberMe: false }))
  await expectOk(signIn(browser))
  expectCookie(browser, mainCookie, authMaxAge)
  await expectOk(browser.run("start_email_code_signin", { emailAddress: first }))
  const emailCode = app.lastCode("sendSigninEmailCode")
  await expectOk(browser.run("verify_email_code_signin_email_code", { emailCode }))
  expectCookie(browser, mainCookie, authMaxAge)
})

test.each([null, "false", 0, {}])("refuses %j as rememberMe", async (rememberMe) => {
  await setup()
  const browser = app.openBrowser()
  const input = { rememberMe } as unknown as Input
  await expect(signIn(browser, input)).rejects.toThrow("400")

  await expect(
    browser.run("start_email_code_signin", { emailAddress: first, ...input })
  ).rejects.toThrow("400")

  await expect(browser.run("start_signup", { emailAddress: second, ...input })).rejects.toThrow(
    "400"
  )

  await expect(
    browser.run("start_password_reset", { emailAddress: first, ...input })
  ).rejects.toThrow("400")

  await expect(startOAuthSignin(browser, input)).rejects.toThrow("400")
  expect(browser.cookies.size).toBe(0)
  expect(await app.database.count("session")).toBe(1)
})

test("cancelling a sign-in deletes its cookie", async () => {
  await setup()
  const browser = app.openBrowser()
  await expectOk(browser.run("start_email_code_signin", { emailAddress: first, rememberMe: false }))
  await expectOk(browser.run("cancel_email_code_signin"))

  expect(browser.setCookies).toEqual([
    `__Host-email_code_signin_session_token=; ${createAttributes(0).join("; ")}`
  ])
})

test("a refused provider sign-in deletes its cookie", async () => {
  await setup()
  const browser = app.openBrowser()
  const authorizationURL = await startOAuthSignin(browser, { rememberMe: false })
  const user = { emailAddress: first, emailAddressVerified: false }
  const callbackURL = app.provider.authorize(authorizationURL, user)
  expect(await openCallback(browser, callbackURL)).toBe("email_address_already_used")

  expect(browser.setCookies).toEqual([
    `__Host-oauth_signin_session_token=; ${createAttributes(0).join("; ")}`
  ])
})

test("an unfinished provider sign-in doesn't change another callback", async () => {
  await setup({ session: { updateAge: 60 } })
  const browser = app.openBrowser()
  await expectOk(signIn(browser))
  await startOAuthSignin(browser, { rememberMe: false })
  const authorizationURL = await startOAuthAccountConnection(app, browser)
  advanceTime(2 * minute)
  expect(await openCallback(browser, app.provider.authorize(authorizationURL))).toBe("ok")
  expectCookie(browser, mainCookie, authMaxAge)
})

test("other cookies of a temporary session keep their lifetime", async () => {
  await setup()
  const browser = app.openBrowser()
  await expectOk(signIn(browser, { rememberMe: false }))
  await expectOk(browser.run("start_password_update"))
  expectCookie(browser, "__Host-password_update_session_token", flowMaxAge)
  await expectOk(browser.run("verify_password_update_user_password", { password }))
  await expectOk(browser.run("set_password_update_new_password", { newPassword }))
  advanceTime(hour)
  await getUserId(app, browser)
  await expectOk(browser.run("get_webauthn_credential_ids"))
  expect(getSetCookies(browser)).toEqual([])
})

describe("remembered devices", () => {
  test("stay remembered after a temporary sign-in", async () => {
    const owner = await setup()
    await registerTwoFactor(owner)
    const userId = await getUserId(app, owner)
    const deviceCookie = `__Host-remembered_device_token_${userId}`
    const browser = app.openBrowser()
    expect(await signIn(browser, { rememberMe: false })).toBe("two_factor_required")
    await expectOk(verifySecondStep(app, browser, "email_code", "", { rememberDevice: true }))
    expectActiveCookiesSet(browser, false)
    expectCookie(browser, deviceCookie, 30 * flowMaxAge)

    browser.close()
    expect([...browser.cookies.keys()].sort()).toEqual([notRememberedCookie, deviceCookie].sort())
    await expectOk(signIn(browser, { rememberMe: false }))
    expectActiveCookiesSet(browser, false)
    await expectOk(signIn(browser))
    expectCookie(browser, mainCookie, authMaxAge)

    await expectOk(browser.run("sign_out"))
    expect([...browser.cookies.keys()]).toEqual([deviceCookie])
    await expectOk(signIn(browser, { rememberMe: false }))
    await expectOk(browser.run("sign_out", { forgetDevice: true }))
    expect([...browser.cookies.keys()]).toEqual([notRememberedCookie])
    expect(await signIn(browser)).toBe("two_factor_required")
  })

  test("aren't needed to stay signed in", async () => {
    await registerTwoFactor(await setup())
    const browser = app.openBrowser()
    expect(await signIn(browser, { rememberMe: true })).toBe("two_factor_required")
    await expectOk(verifySecondStep(app, browser, "email_code", ""))
    browser.close()
    expect([...browser.cookies.keys()]).toEqual([mainCookie])
  })
})

describe("several accounts in one browser", () => {
  // The first account in the browser is active last.
  async function signInToBoth(firstInput: Input, secondInput: Input) {
    await setup(switching)
    await signUp(app, app.openBrowser(), { emailAddress: second })
    const browser = app.openBrowser()
    await expectOk(signIn(browser, firstInput))
    const firstId = getAuthSessionId(browser)
    await expectOk(signIn(browser, secondInput, second))
    const secondId = getAuthSessionId(browser)
    return { browser, firstId, secondId }
  }

  test.each([
    [true, false],
    [false, true],
    [false, false],
    [true, true]
  ])("keep their own choice: %s and %s", async (firstChoice, secondChoice) => {
    const { browser, firstId, secondId } = await signInToBoth(
      { rememberMe: firstChoice },
      { rememberMe: secondChoice }
    )

    const maxAges: Record<string, number | null> = {
      [firstId]: firstChoice ? authMaxAge : null,
      [secondId]: secondChoice ? authMaxAge : null
    }

    const expectCookies = (activeId: string, otherId: string) => {
      expectActiveCookiesSet(browser, maxAges[activeId] !== null)
      expectCookie(browser, `${mainCookie}_${activeId}`, maxAges[activeId]!)
      expectCookie(browser, `${mainCookie}_${otherId}`, maxAges[otherId]!)
    }

    expectCookies(secondId, firstId)

    for (let i = 0; i < 2; i++) {
      await expectOk(browser.run("switch_account", { authSessionId: firstId }))
      expectCookies(firstId, secondId)
      await expectOk(browser.run("switch_account", { authSessionId: secondId }))
      expectCookies(secondId, firstId)
    }

    advanceTime(2 * hour)
    await expectOk(browser.run("switch_account", { authSessionId: firstId }))
    expectCookies(firstId, secondId)

    browser.close()

    expect(browser.cookies.has(notRememberedCookie)).toBe(!firstChoice)

    expect(await getAccounts(browser)).toEqual([
      ...(firstChoice ? [`*${first}`] : []),
      ...(secondChoice ? [second] : [])
    ])
  })

  test("extending the active account keeps its choice", async () => {
    const { browser, firstId, secondId } = await signInToBoth({}, { rememberMe: false })

    for (const [id, persistent] of [
      [secondId, false],
      [firstId, true],
      [secondId, false]
    ] as const) {
      await expectOk(browser.run("switch_account", { authSessionId: id }))
      advanceTime(2 * hour)
      await expectOk(browser.run("get_webauthn_credential_ids"))
      expect(browser.setCookies).toHaveLength(persistent ? 2 : 0)

      if (persistent) {
        expectCookie(browser, `${mainCookie}_${id}`, authMaxAge)
        expectCookie(browser, renewedCookie, authMaxAge)
      }
    }

    browser.close()
    expect(await getAccounts(browser)).toEqual([first])
    await expectOk(browser.run("switch_account", { authSessionId: firstId }))
    expectCookie(browser, mainCookie, authMaxAge)
    expect(await getAccounts(browser)).toEqual([`*${first}`])
  })

  test("setCookie isn't called to extend a temporary account", async () => {
    const setCookie = vi.fn<SetCookie>()
    await setup({ ...switching, setCookie })
    const browser = app.openBrowser()
    await expectOk(signIn(browser, { rememberMe: false }))
    advanceTime(2 * hour)
    setCookie.mockClear()
    await app.auth.validateRequestAuthSessionToken(browser.openPage())
    expect(setCookie).not.toHaveBeenCalled()
    browser.close()
    expect([...browser.cookies.keys()]).toEqual([notRememberedCookie])
  })

  test("signing in again replaces the choice of that account only", async () => {
    const { browser, firstId } = await signInToBoth({}, { rememberMe: false })
    await expectOk(signIn(browser, { rememberMe: false }))
    expectActiveCookiesSet(browser, false)
    expect(browser.cookies.has(`${mainCookie}_${firstId}`)).toBe(false)
    await expectOk(signIn(browser, {}, second))
    expectCookie(browser, mainCookie, authMaxAge)
    expectCookie(browser, `${mainCookie}_${getAuthSessionId(browser)}`, authMaxAge)
    browser.close()
    expect(await getAccounts(browser)).toEqual([`*${second}`])
  })

  test("signing out deletes the cookies of temporary accounts", async () => {
    const { browser, firstId, secondId } = await signInToBoth({}, { rememberMe: false })
    advanceTime(2 * hour)
    await expectOk(browser.run("get_webauthn_credential_ids"))
    await expectOk(browser.run("sign_out"))
    const deleted = createAttributes(0).join("; ")

    expect(browser.setCookies.sort()).toEqual(
      [mainCookie, renewedCookie, temporaryCookie, `${mainCookie}_${secondId}`]
        .map((name) => `${name}=; ${deleted}`)
        .sort()
    )

    expect([...browser.cookies.keys()].sort()).toEqual(
      [notRememberedCookie, `${mainCookie}_${firstId}`].sort()
    )

    await expectOk(signIn(browser, { rememberMe: false }, second))
    await expectOk(browser.run("sign_out_all_accounts"))
    expect(getSetCookies(browser)).toEqual([])
    expect(browser.cookies.size).toBe(0)
    expect(await app.database.count("session")).toBe(2)
  })

  test("a temporary account can be signed out while another is active", async () => {
    const { browser, firstId, secondId } = await signInToBoth({ rememberMe: false }, {})
    await expectOk(browser.run("sign_out", { authSessionId: firstId }))
    expect(browser.cookies.has(`${mainCookie}_${firstId}`)).toBe(false)
    expect(getAuthSessionId(browser)).toBe(secondId)
    expect(await getAccounts(browser)).toEqual([`*${second}`])
  })
})

// An older request extends a remembered session, and its response arrives after a newer choice.
describe.each([
  ["__Host-", {}],
  ["__Host-myapp_", { cookies: { prefix: "myapp" } }],
  ["__Secure-", { cookies: { domain: "example.com" } }]
] as [prefix: string, options: TestAppOptions][])(
  "a slow response with %s cookies",
  (_, options) => {
    describe.each(["an action", "a page"])("from %s", (source) => {
      async function extend(browser: Browser, setCookie: ReturnType<typeof vi.fn<SetCookie>>) {
        advanceTime(2 * hour)
        const slow = copyBrowser(app, browser)

        if (source === "an action") {
          await expectOk(slow.run("get_webauthn_credential_ids"))
          expect(slow.setCookies.length).toBeGreaterThan(0)
          return () => applyResponse(browser, slow)
        }

        setCookie.mockClear()
        await app.auth.validateRequestAuthSessionToken(slow.openPage())
        const calls = [...setCookie.mock.calls]
        expect(calls.length).toBeGreaterThan(0)
        return () => applySetCookie(browser, { mock: { calls } })
      }

      async function start(more: TestAppOptions = {}) {
        const setCookie = vi.fn<SetCookie>()
        await setup({ ...options, ...more, ...(source === "a page" && { setCookie }) })
        return { extend: (browser: Browser) => extend(browser, setCookie) }
      }

      const getSessionId = async (browser: Browser) =>
        (await app.auth.validateRequestAuthSessionToken(browser.openPage())).authSession.id

      const expectSignedOut = (browser: Browser) =>
        expect(app.auth.validateRequestAuthSessionToken(browser.openPage())).rejects.toThrow(
          InvalidAuthSessionTokenError
        )

      test("keeps a newer temporary sign-in, which still ends with the browser", async () => {
        const { extend } = await start()
        const browser = app.openBrowser()
        await expectOk(signIn(browser))
        const arrive = await extend(browser)
        await expectOk(signIn(browser, { rememberMe: false }))
        const sessionId = await getSessionId(browser)
        arrive()
        expect(await getSessionId(browser)).toBe(sessionId)
        browser.close()
        await expectSignedOut(browser)

        await expectOk(signIn(browser))
        const remembered = await getSessionId(browser)
        browser.close()
        expect(await getSessionId(browser)).toBe(remembered)
      })

      test("doesn't undo signing out of a temporary sign-in", async () => {
        const { extend } = await start()
        const browser = app.openBrowser()
        await expectOk(signIn(browser))
        const arrive = await extend(browser)
        await expectOk(signIn(browser, { rememberMe: false }))
        await expectOk(browser.run("sign_out"))
        arrive()
        await expectSignedOut(browser)
      })

      async function startWithAccounts(secondInput: Input) {
        const { extend } = await start(switching)
        await signUp(app, app.openBrowser(), { emailAddress: second })
        const browser = app.openBrowser()
        await expectOk(signIn(browser, secondInput, second))
        const secondId = await getSessionId(browser)
        await expectOk(signIn(browser))
        return { browser, extend, firstId: await getSessionId(browser), secondId }
      }

      test("keeps a switch to a temporary account, and no account is active after it", async () => {
        const { browser, extend, firstId, secondId } = await startWithAccounts({
          rememberMe: false
        })

        const arrive = await extend(browser)
        await expectOk(browser.run("switch_account", { authSessionId: secondId }))
        arrive()
        expect(await getAccounts(browser)).toEqual([`*${second}`, first])
        browser.close()
        expect(await getAccounts(browser)).toEqual([first])
        await expectSignedOut(browser)

        await expectOk(browser.run("switch_account", { authSessionId: firstId }))
        browser.close()
        expect(await getAccounts(browser)).toEqual([`*${first}`])
      })

      test("keeps a switch back to the remembered account", async () => {
        const { browser, extend, firstId, secondId } = await startWithAccounts({
          rememberMe: false
        })

        const arrive = await extend(browser)
        await expectOk(browser.run("switch_account", { authSessionId: secondId }))
        await expectOk(browser.run("switch_account", { authSessionId: firstId }))
        arrive()
        expect(await getAccounts(browser)).toEqual([`*${first}`, second])
        browser.close()
        expect(await getAccounts(browser)).toEqual([`*${first}`])
      })

      test("doesn't bring back a session that signing in again replaced", async () => {
        const { browser, extend } = await startWithAccounts({})
        const arrive = await extend(browser)
        await expectOk(signIn(browser, { rememberMe: false }))
        arrive()
        expect(await getAccounts(browser)).toEqual([`*${first}`, second])
        browser.close()
        expect(await getAccounts(browser)).toEqual([second])
        await expectSignedOut(browser)
      })

      test("doesn't pick an account after signing out of a temporary one", async () => {
        const { browser, extend, secondId } = await startWithAccounts({ rememberMe: false })
        const arrive = await extend(browser)
        await expectOk(browser.run("switch_account", { authSessionId: secondId }))
        await expectOk(browser.run("sign_out"))
        arrive()
        expect(await getAccounts(browser)).toEqual([first])
        await expectSignedOut(browser)
      })
    })
  }
)
