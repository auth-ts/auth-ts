import { createHash } from "node:crypto"
import { afterEach, expect, onTestFinished, vi } from "vitest"
import {
  type AuthMethod,
  getSessionIdKey,
  type OAuthCallbackErrorCode,
  type SessionTokenKey,
  sessionTokenCookieNames
} from "../../src/action_definitions"
import {
  type ActionErrorCode,
  type ActionInput,
  type ActionName,
  type ActionResult,
  createAuthClient
} from "../../src/client"
import {
  type Auth,
  type AuthOptions,
  type CodeOptions,
  createAuth,
  type EmailCodeDelivery,
  type EmailCodePurpose,
  type OAuthProvider,
  type OAuthUser,
  type PasskeyAlgorithm,
  type PhoneCodeDelivery,
  type PasskeySigninAttempt,
  type PhoneCodePurpose,
  type TOTPAlgorithm,
  type TwoFactorMethod,
  type ValidatePassword
} from "../../src/index"
import type { IdOption } from "../../src/ids"
import { resolveRateLimit } from "../../src/ratelimit"
import { decodeId } from "../../src/session_token"
import { type CreateTestDatabase, createSQLiteDatabase, type TestDatabase } from "./databases"
import {
  createPasskey,
  type CredentialOptions,
  type PasskeyCredential,
  type SignatureOptions,
  type TestPasskey
} from "./passkey"
import { createProviderServer, type ProviderServer } from "./provider"

export const origin = "https://example.com"
export const password = "correct horse battery"
export const newPassword = "another horse battery"
export const leakedPassword = "password1234"
export const totpEncryptionKey = "a test key with at least 32 characters"

export interface Email {
  type: string
  emailAddress: string
  value?: string
}

export type EmailType =
  | "sendSignupEmailAddressVerificationCodeEmail"
  | "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
  | "sendIdentityVerificationEmailCode"
  | "sendSignedInNotificationEmail"
  | "sendEmailAddressUpdatedNotificationEmail"
  | "sendSigninEmailCode"
  | "sendPasswordResetEmailCodeEmail"
  | "sendPasswordUpdatedEmail"
  | "sendPasswordRemovedEmail"
  | "sendEmailAddressRemovedNotificationEmail"
  | "sendPasskeyOnlyUpdatedNotificationEmail"
  | "sendRecoveryCodesGeneratedNotificationEmail"
  | "sendAccountRecoveredNotificationEmail"
  | "sendPasskeyRegisteredNotificationEmail"
  | "sendPasskeyDeletedNotificationEmail"
  | "sendOAuthAccountConnectedNotificationEmail"
  | "sendOAuthAccountDisconnectedNotificationEmail"
  | "sendTwoFactorEmailCode"
  | "sendTwoFactorRegisteredNotificationEmail"
  | "sendTwoFactorDeletedNotificationEmail"
  | "sendRecoveryCodeUsedNotificationEmail"

export interface Text {
  type: string
  phoneNumber: string
  value: string
}

export type TextType =
  | "sendSignupPhoneNumberVerificationCode"
  | "sendPhoneNumberUpdateNewPhoneNumberVerificationCode"
  | "sendIdentityVerificationPhoneCode"
  | "sendSigninPhoneCode"
  | "sendPasswordResetPhoneCode"
  | "sendTwoFactorPhoneCode"

// Everything a sendCode received.
export type Delivery =
  | (EmailCodeDelivery & { channel: "emailAddress" })
  | (PhoneCodeDelivery & { channel: "phoneNumber" })

// Codes are listed under the name of the function in src that sends them, which depends on their purpose.
const emailCodeTypes: Record<EmailCodePurpose, EmailType> = {
  signup: "sendSignupEmailAddressVerificationCodeEmail",
  signin: "sendSigninEmailCode",
  email_address_update: "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail",
  identity_verification: "sendIdentityVerificationEmailCode",
  password_reset: "sendPasswordResetEmailCodeEmail",
  two_factor: "sendTwoFactorEmailCode"
}

const phoneCodeTypes: Record<PhoneCodePurpose, TextType> = {
  signup: "sendSignupPhoneNumberVerificationCode",
  signin: "sendSigninPhoneCode",
  phone_number_update: "sendPhoneNumberUpdateNewPhoneNumberVerificationCode",
  identity_verification: "sendIdentityVerificationPhoneCode",
  password_reset: "sendPasswordResetPhoneCode",
  two_factor: "sendTwoFactorPhoneCode"
}

export interface TestAppOptions extends Pick<
  AuthOptions,
  | "allowSignin"
  | "allowSignup"
  | "applicationActions"
  | "basePath"
  | "clientIPAddressHeader"
  | "clientIPCountryHeader"
  | "cookies"
  | "jwt"
  | "logs"
  | "onAccountDeleted"
  | "onSignin"
  | "onSignup"
  | "origin"
  | "rateLimit"
  | "session"
  | "setCookie"
  | "trustedOrigins"
> {
  methods?: AuthMethod[]
  disabledMethods?: Exclude<AuthMethod, "oauth">[]
  allowPasskeyOnly?: boolean
  registrationAlgorithms?: readonly PasskeyAlgorithm[]
  validatePassword?: ValidatePassword
  twoFactor?: {
    methods: TwoFactorMethod[]
    enabled?: boolean
    allowRememberDevice?: boolean
    encryptionKey?: string | string[]
    algorithm?: TOTPAlgorithm
    // Everything the app has by default.
    identityVerification?: boolean | CodeOptions
  }
  // Where codes go. Everything the app has by default.
  signinCode?: CodeOptions
  passwordReset?: boolean | CodeOptions
  // Replaces the test provider, which is called acme.
  oauth?: Record<string, OAuthProvider>
  // Whether the app can send emails.
  emailAddress?: boolean
  // Whether the app can send texts.
  phoneNumber?: boolean
  username?: boolean
  notices?: boolean
  names?: { plural?: boolean; camelCase?: boolean }
  id?: IdOption | undefined
  createDatabase?: CreateTestDatabase
  changeOptions?: (options: AuthOptions) => AuthOptions
  // Every delivery and every request is added to these, in order.
  deliveries?: Delivery[]
  requests?: Request[]
}

export interface BrowserOptions {
  // The account the page was loaded with.
  sessionId?: string
  baseURL?: string
  headers?: Record<string, string>
}

type SessionIdKey = `${string}SessionId`

// The IDs of pending sessions can be left out, because the browser sends the ones it has.
export type TestInput<A extends ActionName> =
  ActionInput<A> extends infer Input
    ? Input extends unknown
      ? { [K in keyof Input as K extends SessionIdKey ? never : K]: Input[K] } & {
          [K in keyof Input as K extends SessionIdKey ? K : never]?: Input[K]
        }
      : never
    : never

type TestParameters<A extends ActionName> =
  {} extends TestInput<A> ? [values?: TestInput<A>] : [values: TestInput<A>]

// Such as { signupSessionId: "..." }, for every pending session this browser could have. It acts like a
// page that was loaded right before the request. Pass an ID to act like an older page.
export function getPageSessionIds(browser: Pick<Browser, "cookies">): Record<string, string> {
  const ids: Record<string, string> = {}

  for (const [key, cookieName] of Object.entries(sessionTokenCookieNames)) {
    const idKey = getSessionIdKey(key as SessionTokenKey)

    // The names end with session_token too, and can have any prefix.
    const [, token] =
      [...browser.cookies].find(([name]) => name.replace(/^(__\w+-)?(.*\.)?/, "") === cookieName) ??
      []

    if (idKey !== null) {
      ids[idKey] = decodeId(token?.split(".")[0] ?? "") ?? ""
    }
  }

  return ids
}

export interface Browser {
  cookies: Map<string, string>
  // The Set-Cookie headers of the last response.
  setCookies: string[]
  sendAction<A extends ActionName>(
    action: A,
    ...parameters: TestParameters<A>
  ): Promise<ActionResult<A>>
  // Sends an action and returns "ok" or its error code.
  run<A extends ActionName>(action: A, values?: TestInput<A>): Promise<"ok" | ActionErrorCode<A>>
  openPage(): Request
  // A POST request to the app's own server.
  submitPage(): Request
  saveCookies(headers: Headers): void
  // Deletes the cookies that have no lifetime.
  close(): void
  // Opens a URL of the library the way a redirect from another site does.
  visit(url: string): Promise<Response>
}

export interface TestApp {
  auth: Auth
  database: TestDatabase
  emails: Email[]
  texts: Text[]
  // The emails and texts that can't be delivered.
  failingMessages: Set<EmailType | TextType>
  logs: Record<string, any>[]
  provider: ProviderServer
  openBrowser(options?: BrowserOptions): Browser
  lastCode(type: EmailType | TextType): string
}

const allMethods: AuthMethod[] = ["password", "passkey", "signinCode"]

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

export function advanceTime(milliseconds: number): void {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ["Date"], now: now + milliseconds })
}

export const minute: number = 60 * 1000
export const hour: number = 60 * minute
export const day: number = 24 * hour

function stubFetch(provider: ProviderServer): void {
  const realFetch = globalThis.fetch
  const hash = createHash("sha1").update(leakedPassword).digest("hex").toUpperCase()

  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (String(input).startsWith("https://acme.test/")) {
      return await provider.fetch(input, init)
    }

    if (!String(input).startsWith("https://api.pwnedpasswords.com/range/")) {
      return await realFetch(input, init)
    }

    return new Response(`${"0".repeat(35)}:1\r\n${hash.slice(5)}:42\r\n`)
  })
}

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const {
    methods = allMethods,
    disabledMethods = [],
    allowPasskeyOnly = false,
    registrationAlgorithms,
    validatePassword,
    twoFactor,
    oauth,
    emailAddress = true,
    phoneNumber = false,
    username = false,
    signinCode = {},
    passwordReset,
    notices = true,
    names,
    id,
    createDatabase = createSQLiteDatabase,
    changeOptions = (options) => options,
    deliveries,
    requests,
    ...authOptions
  } = options

  const configured = [...methods, ...disabledMethods]

  const database = await createDatabase({
    authMethods: {
      password: configured.includes("password"),
      passkey: configured.includes("passkey"),
      signinCode: configured.includes("signinCode"),
      oauth: configured.includes("oauth")
    },
    passkeyOnly: configured.includes("passkey") && allowPasskeyOnly,
    twoFactor: configured.includes("password") && twoFactor !== undefined,
    twoFactorTOTP:
      configured.includes("password") && (twoFactor?.methods.includes("totp") ?? false),
    emailAddress,
    phoneNumber,
    username,
    ipCountry: options.clientIPCountryHeader !== undefined,
    rateLimitsInDatabase: resolveRateLimit(options.rateLimit) === "database",
    id,
    ...names
  })

  onTestFinished(async () => {
    const tables = await database.tables().catch(() => [])

    if (tables.some((table) => /^verifications?$/.test(table))) {
      expect(await database.countOrphans()).toBe(0)
    }
  })

  const emails: Email[] = []
  const texts: Text[] = []
  const failingMessages = new Set<EmailType | TextType>()
  const logs: Record<string, any>[] = []

  vi.spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(JSON.parse(line))
  })

  const provider = createProviderServer()
  stubFetch(provider)

  function deliverEmail(type: EmailType, emailAddress: string, values: unknown[]): void {
    if (failingMessages.has(type)) {
      throw new Error("the email provider is down")
    }

    emails.push({ type, emailAddress, ...(values.length > 0 && { value: values.join(" ") }) })
  }

  function send(type: EmailType) {
    return async function (
      this: unknown,
      emailAddress: string,
      ...values: (string | number | boolean)[]
    ) {
      // Every one is called on its option, so that it can use the other fields.
      expect(this).toHaveProperty(type)
      deliverEmail(type, emailAddress, values)
    }
  }

  // Every code has to come with the request that asked for it, not a copy or another one.
  const activeRequests = new Set<Request>()

  function expectActiveRequest(request: Request): void {
    expect(activeRequests.has(request)).toBe(true)
    expect(request.bodyUsed).toBe(true)
  }

  function getMethod<T extends object>(method: Exclude<AuthMethod, "oauth">, emailFunctions: T) {
    return configured.includes(method)
      ? { enabled: !disabledMethods.includes(method), ...emailFunctions }
      : undefined
  }

  // Those of a second step can also go to an address from a provider.
  const emailNotices = notices && emailAddress

  const testOptions = {
    ...authOptions,
    database: database.database,
    username: username ? {} : undefined,
    emailAddress: emailAddress
      ? {
          async sendCode(delivery: EmailCodeDelivery) {
            const { to, code, purpose, request } = delivery
            expectActiveRequest(request)
            deliveries?.push({ channel: "emailAddress", ...delivery })
            deliverEmail(emailCodeTypes[purpose], to, [code])
          },
          ...(notices && {
            sendSignedInNotificationEmail: send("sendSignedInNotificationEmail"),
            sendEmailAddressUpdatedNotificationEmail: send(
              "sendEmailAddressUpdatedNotificationEmail"
            ),
            sendEmailAddressRemovedNotificationEmail: send(
              "sendEmailAddressRemovedNotificationEmail"
            ),
            sendRecoveryCodesGeneratedNotificationEmail: send(
              "sendRecoveryCodesGeneratedNotificationEmail"
            ),
            sendOAuthAccountConnectedNotificationEmail: send(
              "sendOAuthAccountConnectedNotificationEmail"
            ),
            sendOAuthAccountDisconnectedNotificationEmail: send(
              "sendOAuthAccountDisconnectedNotificationEmail"
            )
          })
        }
      : undefined,
    phoneNumber: phoneNumber
      ? {
          async sendCode(delivery: PhoneCodeDelivery) {
            const { to, code, purpose, request } = delivery
            expectActiveRequest(request)
            deliveries?.push({ channel: "phoneNumber", ...delivery })
            const type = phoneCodeTypes[purpose]

            if (failingMessages.has(type)) {
              throw new Error("the text provider is down")
            }

            texts.push({ type, phoneNumber: to, value: code })
          }
        }
      : undefined,
    password: getMethod("password", {
      reset: passwordReset,
      ...(validatePassword && { validate: validatePassword }),
      ...(emailNotices && {
        sendPasswordUpdatedEmail: send("sendPasswordUpdatedEmail"),
        sendPasswordRemovedEmail: send("sendPasswordRemovedEmail")
      }),
      ...(twoFactor && {
        twoFactor: {
          enabled: twoFactor.enabled,
          allowRememberDevice: twoFactor.allowRememberDevice,
          ...(twoFactor.identityVerification !== undefined && {
            identityVerification: twoFactor.identityVerification
          }),
          emailAddress: twoFactor.methods.includes("email_code"),
          phoneNumber: twoFactor.methods.includes("phone_code"),
          ...(twoFactor.methods.includes("totp") && {
            totp: {
              issuer: "Example",
              encryptionKey: twoFactor.encryptionKey ?? totpEncryptionKey,
              ...(twoFactor.algorithm && { algorithm: twoFactor.algorithm })
            }
          }),
          ...(notices && {
            sendTwoFactorRegisteredNotificationEmail: send(
              "sendTwoFactorRegisteredNotificationEmail"
            ),
            sendTwoFactorDeletedNotificationEmail: send("sendTwoFactorDeletedNotificationEmail"),
            sendRecoveryCodeUsedNotificationEmail: send("sendRecoveryCodeUsedNotificationEmail")
          })
        }
      })
    }),
    passkey: getMethod("passkey", {
      ...(allowPasskeyOnly && { allowPasskeyOnly }),
      ...(registrationAlgorithms && { registrationAlgorithms }),
      ...(emailNotices && {
        sendPasskeyRegisteredNotificationEmail: send("sendPasskeyRegisteredNotificationEmail"),
        sendPasskeyDeletedNotificationEmail: send("sendPasskeyDeletedNotificationEmail"),
        sendPasskeyOnlyUpdatedNotificationEmail: send("sendPasskeyOnlyUpdatedNotificationEmail"),
        sendAccountRecoveredNotificationEmail: send("sendAccountRecoveredNotificationEmail")
      })
    }),
    signinCode: getMethod("signinCode", signinCode),
    oauth: configured.includes("oauth") ? (oauth ?? { acme: provider.config }) : undefined
  } as AuthOptions

  const auth = createAuth(changeOptions(testOptions))
  const { handleRequest } = auth

  auth.handleRequest = async (input) => {
    activeRequests.add(input.request)
    requests?.push(input.request)

    try {
      return await handleRequest(input)
    } finally {
      activeRequests.delete(input.request)
    }
  }

  function openBrowser({
    sessionId,
    baseURL = origin,
    headers = {}
  }: BrowserOptions = {}): Browser {
    function getHeaders(): Record<string, string> {
      return {
        "Sec-Fetch-Site": "same-origin",
        Cookie: Array.from(browser.cookies, ([name, value]) => `${name}=${value}`).join("; "),
        ...headers
      }
    }

    async function send(request: Request): Promise<Response> {
      const response = await auth.handleRequest({ request })
      saveCookies(response.headers)
      return response
    }

    function saveCookies(headers: Headers): void {
      browser.setCookies = headers.getSetCookie()

      for (const cookie of browser.setCookies) {
        const [pair] = cookie.split("; ")
        const name = pair!.slice(0, pair!.indexOf("="))

        if (cookie.includes("Max-Age=0;")) {
          browser.cookies.delete(name)
        } else {
          browser.cookies.set(name, pair!.slice(name.length + 1))
        }

        if (cookie.includes("Max-Age=")) {
          temporaryCookies.delete(name)
        } else {
          temporaryCookies.add(name)
        }
      }
    }

    const temporaryCookies = new Set<string>()

    const client = createAuthClient({
      baseURL,
      basePath: options.basePath,
      getSessionId: () => sessionId,
      fetch: (url, init) =>
        send(
          new Request(url, {
            ...init,
            headers: { ...(init.headers as Record<string, string>), ...getHeaders() }
          })
        )
    })

    const browser: Browser = {
      cookies: new Map(),
      setCookies: [],
      async sendAction(action, ...[values]) {
        const result = await client.sendAction(
          action,
          ...([{ ...getPageSessionIds(browser), ...values }] as any)
        )

        // Whatever a test is about, an error has to be logged under the action that was sent.
        for (const { type, requestId, action: loggedAction } of logs) {
          if (type === "action_internal_error" && requestId === result.requestId) {
            expect(loggedAction).toBe(action)
          }
        }

        return result
      },
      async run(action, values) {
        const result = await browser.sendAction(action, ...([values] as any))
        return result.ok ? "ok" : result.errorCode
      },
      openPage: () => new Request(baseURL, { headers: getHeaders() }),
      submitPage: () => new Request(baseURL, { method: "POST", headers: getHeaders() }),
      saveCookies,
      close() {
        temporaryCookies.forEach((name) => browser.cookies.delete(name))
        temporaryCookies.clear()
      },
      visit(url) {
        const { Origin: _, ...sent } = getHeaders()
        return send(new Request(url, { headers: { ...sent, "Sec-Fetch-Site": "cross-site" } }))
      }
    }

    return browser
  }

  return {
    auth,
    database,
    emails,
    texts,
    failingMessages,
    logs,
    provider,
    openBrowser,
    lastCode(type) {
      const message = [...emails, ...texts].findLast((message) => message.type === type)

      if (message?.value === undefined) {
        throw new Error(`no ${type} was sent`)
      }

      return message.value
    }
  }
}

export async function verifySignupEmailAddress(
  app: TestApp,
  browser: Browser,
  emailAddress: string
): Promise<void> {
  await expectOk(browser.run("start_signup", { emailAddress }))

  await expectOk(
    browser.run("verify_signup_email_address_verification_code", {
      verificationCode: app.lastCode("sendSignupEmailAddressVerificationCodeEmail")
    })
  )
}

export async function createSignupPasskeyCredential(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey = createPasskey(),
  options?: CredentialOptions
): Promise<PasskeyCredential> {
  const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())
  return passkey.createCredential(signupSession.passkeyRegistrationChallenge!, {
    userHandle: signupSession.webauthnUserHandle,
    ...options
  })
}

export async function createPasskeyRegistrationCredential(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey = createPasskey(),
  options?: CredentialOptions
): Promise<PasskeyCredential> {
  const { passkeyRegistrationSession } =
    await app.auth.validateRequestPasskeyRegistrationSessionToken(browser.openPage())

  return passkey.createCredential(passkeyRegistrationSession.passkeyRegistrationChallenge!, {
    userHandle: passkeyRegistrationSession.webauthnUserHandle,
    ...options
  })
}

export async function createAccountRecoveryPasskeyCredential(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey = createPasskey(),
  options?: CredentialOptions
): Promise<PasskeyCredential> {
  const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
    browser.openPage()
  )

  return passkey.createCredential(accountRecoverySession.passkeyRegistrationChallenge!, {
    userHandle: accountRecoverySession.webauthnUserHandle,
    ...options
  })
}

export async function signUp(
  app: TestApp,
  browser: Browser,
  options: { emailAddress?: string; password?: string | null; passkey?: TestPasskey } = {}
): Promise<string> {
  const { emailAddress = "user@example.com", passkey } = options
  await verifySignupEmailAddress(app, browser, emailAddress)

  if (passkey !== undefined) {
    await expectOk(
      browser.run(
        "set_signup_passkey_webauthn_credential",
        await createSignupPasskeyCredential(app, browser, passkey)
      )
    )

    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "My passkey" }))
  } else if (options.password === null) {
    await expectOk(browser.run("complete_code_signup"))
  } else {
    await expectOk(browser.run("set_signup_password", { password: options.password ?? password }))
  }

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  return session.userId
}

export async function verifySignupPhoneNumber(
  app: TestApp,
  browser: Browser,
  phoneNumber: string
): Promise<void> {
  await expectOk(browser.run("start_signup", { phoneNumber }))

  await expectOk(
    browser.run("verify_signup_phone_number_verification_code", {
      verificationCode: app.lastCode("sendSignupPhoneNumberVerificationCode")
    })
  )
}

export async function verifyIdentityWithPhoneCode(app: TestApp, browser: Browser): Promise<void> {
  await expectOk(browser.run("issue_identity_verification_phone_code"))

  await expectOk(
    browser.run("verify_identity_verification_phone_code", {
      phoneCode: app.lastCode("sendIdentityVerificationPhoneCode")
    })
  )
}

export async function verifyIdentityWithEmailCode(app: TestApp, browser: Browser): Promise<void> {
  await expectOk(browser.run("issue_identity_verification_email_code"))

  await expectOk(
    browser.run("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })
  )
}

export async function startOAuthIdentityVerification(
  browser: Browser,
  provider = "acme"
): Promise<string> {
  const result = await browser.sendAction("issue_identity_verification_oauth_authorization_url", {
    provider,
    ...oauthURLs
  })

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return result.values.authorizationURL
}

export async function verifyIdentityWithOAuth(
  app: TestApp,
  browser: Browser,
  user?: Partial<OAuthUser>
): Promise<"ok" | OAuthCallbackErrorCode> {
  const authorizationURL = await startOAuthIdentityVerification(browser)
  return await openCallback(browser, app.provider.authorize(authorizationURL, user))
}

export async function getUserId(app: TestApp, browser: Browser): Promise<string> {
  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  return session.userId
}

export async function signIdentityVerification(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey
): Promise<ReturnType<TestPasskey["sign"]>> {
  const { identityVerificationSession } =
    await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

  return passkey.sign(identityVerificationSession.passkeyVerificationChallenge!)
}

// What a sign-in page does. Only this browser can finish it.
export async function createPasskeySigninAttempt(
  app: TestApp,
  browser: Browser
): Promise<PasskeySigninAttempt> {
  const { headers, ...attempt } = await app.auth.createPasskeySigninAttempt(browser.openPage())
  browser.saveCookies(headers)
  return attempt
}

export async function signInWithPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey,
  options?: SignatureOptions
): Promise<string> {
  const { id, challenge } = await createPasskeySigninAttempt(app, browser)

  return await browser.run("verify_passkey_signin_webauthn_signature", {
    passkeySigninAttemptId: id,
    ...passkey.sign(challenge, options)
  })
}

export async function registerPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey = createPasskey(),
  passkeyName = "My passkey"
): Promise<string> {
  await expectOk(browser.run("start_passkey_registration"))
  await verifyIdentityWithEmailCode(app, browser)

  await expectOk(
    browser.run(
      "set_passkey_registration_passkey_webauthn_credential",
      await createPasskeyRegistrationCredential(app, browser, passkey)
    )
  )

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  const existing = await app.auth.getUserPasskeys(session.userId)
  await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName }))
  const passkeys = await app.auth.getUserPasskeys(session.userId)
  return passkeys.find(({ id }) => !existing.some((key) => key.id === id))!.id
}

export async function verifyIdentityWithPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey
): Promise<void> {
  await expectOk(
    browser.run(
      "verify_identity_verification_passkey_webauthn_signature",
      await signIdentityVerification(app, browser, passkey)
    )
  )
}

export async function generateRecoveryCodes(
  app: TestApp,
  browser: Browser,
  passkey?: TestPasskey
): Promise<string[]> {
  await expectOk(browser.run("start_recovery_code_generation"))

  if (passkey === undefined) {
    await verifyIdentityWithEmailCode(app, browser)
  } else {
    await verifyIdentityWithPasskey(app, browser, passkey)
  }

  const result = await browser.sendAction("confirm_recovery_code_generation")

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return result.values.recoveryCodes
}

export async function updatePasskeyOnly(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey,
  passkeyOnly: boolean
): Promise<void> {
  await expectOk(browser.run("start_passkey_only_update", { passkeyOnly }))
  await verifyIdentityWithPasskey(app, browser, passkey)
  await expectOk(browser.run("confirm_passkey_only_update"))
}

export async function registerAccountRecoveryPasskey(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey
): Promise<void> {
  await expectOk(
    browser.run(
      "set_account_recovery_passkey_webauthn_credential",
      await createAccountRecoveryPasskeyCredential(app, browser, passkey)
    )
  )

  const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
    browser.openPage()
  )

  const { webauthnCredentialId: _, ...signature } = passkey.sign(
    accountRecoverySession.passkeyVerificationChallenge
  )

  await expectOk(browser.run("verify_account_recovery_passkey_webauthn_signature", signature))
}

// The account needs a passkey. It is left with every one of these flows unfinished.
export async function startPasskeyOnlyFlows(
  app: TestApp,
  browser: Browser,
  username: string
): Promise<void> {
  const userId = await getUserId(app, browser)
  await expectOk(browser.run("set_username", { username }))
  await expectOk(browser.run("start_username_update"))
  const [recoveryCode] = await generateRecoveryCodes(app, browser)

  await app.database.query(`UPDATE user SET passkey_only = TRUE WHERE id = '${userId}'`)
  await expectOk(browser.run("start_account_recovery", { recoveryCode: recoveryCode! }))
  await app.database.query(`UPDATE user SET passkey_only = FALSE WHERE id = '${userId}'`)

  await expectOk(browser.run("start_recovery_code_generation"))
  await expectOk(browser.run("start_passkey_only_update", { passkeyOnly: true }))
}

export const allMethodsWithOAuth: AuthMethod[] = [...allMethods, "oauth"]

export const oauthURLs = { redirectURL: "/account", errorURL: "/sign-in" }

export async function startOAuthSignin(browser: Browser, provider = "acme"): Promise<string> {
  const result = await browser.sendAction("start_oauth_signin", { provider, ...oauthURLs })

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return result.values.authorizationURL
}

// Returns "ok" or the error code the browser was sent to the error page with.
export async function openCallback(
  browser: Browser,
  callbackURL: string
): Promise<"ok" | OAuthCallbackErrorCode> {
  const response = await browser.visit(callbackURL)

  if (response.status !== 302) {
    throw new Error(`expected a redirect, got ${response.status}`)
  }

  const { searchParams } = new URL(response.headers.get("Location")!)
  return (searchParams.get("error") as OAuthCallbackErrorCode | null) ?? "ok"
}

export async function signInWithOAuth(
  app: TestApp,
  browser: Browser,
  user?: Partial<OAuthUser>
): Promise<"ok" | OAuthCallbackErrorCode> {
  const authorizationURL = await startOAuthSignin(browser)
  return await openCallback(browser, app.provider.authorize(authorizationURL, user))
}

export async function startOAuthAccountConnection(
  app: TestApp,
  browser: Browser,
  provider = "acme"
): Promise<string> {
  await expectOk(browser.run("start_oauth_account_connection", { provider, ...oauthURLs }))
  await verifyIdentityWithEmailCode(app, browser)
  const result = await browser.sendAction("issue_oauth_account_connection_authorization_url")

  if (!result.ok) {
    throw new Error(`expected the action to succeed, got ${result.errorCode}`)
  }

  return result.values.authorizationURL
}

export async function connectOAuthAccount(
  app: TestApp,
  browser: Browser,
  user?: Partial<OAuthUser>
): Promise<"ok" | OAuthCallbackErrorCode> {
  const authorizationURL = await startOAuthAccountConnection(app, browser)
  return await openCallback(browser, app.provider.authorize(authorizationURL, user))
}

export async function startApplicationAction(
  app: TestApp,
  browser: Browser,
  operationId?: string,
  action = "export_data"
): Promise<string> {
  const { headers, ...result } = await app.auth.startApplicationAction(browser.submitPage(), {
    action,
    operationId
  })

  browser.saveCookies(headers)
  return result.operationId
}

// The same cookies, as when several requests are sent at once.
export function copyBrowser(app: TestApp, browser: Browser): Browser {
  const copy = app.openBrowser()
  browser.cookies.forEach((value, name) => copy.cookies.set(name, value))
  return copy
}

// Browsers can send cookies in any order.
export function sortCookies(browser: Browser, compare: (a: string, b: string) => number): void {
  const cookies = [...browser.cookies].sort(([a], [b]) => compare(a, b))
  browser.cookies.clear()
  cookies.forEach(([name, value]) => browser.cookies.set(name, value))
}

export function applyResponse(browser: Browser, response: Browser): void {
  const headers = new Headers()
  response.setCookies.forEach((cookie) => headers.append("Set-Cookie", cookie))
  browser.saveCookies(headers)
}

// The session of the active account.
export function getSessionId(browser: Browser): string {
  const otherNames = Object.values(sessionTokenCookieNames).filter(
    (name) => name !== sessionTokenCookieNames.sessionToken
  )

  // The names of the other cookies end with session_token too, such as signup_session_token.
  const names = [...browser.cookies.keys()].filter(
    (name) => !otherNames.some((otherName) => name.endsWith(otherName))
  )

  const name =
    names.find((name) => name.endsWith("session_token_temporary")) ??
    names.find((name) => name.endsWith("session_token"))

  return decodeId(browser.cookies.get(name ?? "")?.split(".")[0] ?? "") ?? ""
}

// Pages get this from validateRequestSessionDeletionSessionToken.
export function getSessionDeletionValues(browser: Browser): {
  sessionDeletionSessionId: string
} {
  const token = browser.cookies.get("__Host-session_deletion_session_token") ?? ""
  return { sessionDeletionSessionId: decodeId(token.split(".")[0]!)! }
}

// Pages get this from validateRequestTwoFactorDeletionSessionToken.
export function getTwoFactorDeletionValues(browser: Browser): {
  twoFactorDeletionSessionId: string
} {
  const token = browser.cookies.get("__Host-two_factor_deletion_session_token") ?? ""
  return { twoFactorDeletionSessionId: decodeId(token.split(".")[0]!)! }
}

export async function expectOk(result: Promise<string>): Promise<void> {
  const value = await result

  if (value !== "ok") {
    throw new Error(`expected the action to succeed, got ${value}`)
  }
}
