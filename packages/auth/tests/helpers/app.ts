import { createHash } from "node:crypto"
import { afterEach, vi } from "vitest"
import type { AuthMethod } from "../../src/action_definitions"
import {
  type ActionErrorCode,
  type ActionInput,
  type ActionName,
  type AuthClient,
  createAuthClient
} from "../../src/client"
import { type Auth, type AuthOptions, createAuth } from "../../src/index"
import { type CreateTestDatabase, createSQLiteDatabase, type TestDatabase } from "./databases"
import { createPasskey, type TestPasskey } from "./passkey"

export const origin = "https://example.com"
export const password = "correct horse battery"
export const newPassword = "another horse battery"
export const leakedPassword = "password1234"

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
  | "sendPasskeyRegisteredNotificationEmail"
  | "sendPasskeyDeletedNotificationEmail"

export interface TestAppOptions extends Pick<
  AuthOptions,
  | "basePath"
  | "clientIPAddressHeader"
  | "cookieDomain"
  | "logs"
  | "rateLimit"
  | "setCookie"
  | "trustedOrigins"
> {
  methods?: AuthMethod[]
  disabledMethods?: AuthMethod[]
  notices?: boolean
  names?: { plural?: boolean; camelCase?: boolean }
  createDatabase?: CreateTestDatabase
}

export interface BrowserOptions {
  baseURL?: string
  headers?: Record<string, string>
}

export interface Browser {
  cookies: Map<string, string>
  // The Set-Cookie headers of the last response.
  setCookies: string[]
  sendAction: AuthClient["sendAction"]
  // Sends an action and returns "ok" or its error code.
  run<A extends ActionName>(action: A, values?: ActionInput<A>): Promise<"ok" | ActionErrorCode<A>>
  openPage(): Request
}

export interface TestApp {
  auth: Auth
  database: TestDatabase
  emails: Email[]
  failingEmails: Set<EmailType>
  logs: Record<string, any>[]
  openBrowser(options?: BrowserOptions): Browser
  lastCode(type: EmailType): string
}

const allMethods: AuthMethod[] = ["password", "passkey", "signinCode"]

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

export function advanceTime(milliseconds: number): void {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ["Date"], now: now + milliseconds })
}

export const minute: number = 60 * 1000
export const hour: number = 60 * minute
export const day: number = 24 * hour

function stubLeakedPasswords(): void {
  const realFetch = globalThis.fetch
  const hash = createHash("sha1").update(leakedPassword).digest("hex").toUpperCase()

  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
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
    notices = true,
    names,
    createDatabase = createSQLiteDatabase,
    ...authOptions
  } = options

  const configured = [...methods, ...disabledMethods]

  const database = await createDatabase({
    authMethods: {
      password: configured.includes("password"),
      passkey: configured.includes("passkey"),
      signinCode: configured.includes("signinCode")
    },
    rateLimitsInDatabase: (options.rateLimit ?? "database") === "database",
    ...names
  })

  const emails: Email[] = []
  const failingEmails = new Set<EmailType>()
  const logs: Record<string, any>[] = []

  vi.spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(JSON.parse(line))
  })

  stubLeakedPasswords()

  function send(type: EmailType) {
    return async (emailAddress: string, value?: string) => {
      if (failingEmails.has(type)) {
        throw new Error("the email provider is down")
      }

      emails.push({ type, emailAddress, ...(value !== undefined && { value }) })
    }
  }

  function getMethod<T extends object>(method: AuthMethod, emailFunctions: T) {
    return configured.includes(method)
      ? { enabled: !disabledMethods.includes(method), ...emailFunctions }
      : undefined
  }

  const auth = createAuth({
    ...authOptions,
    database: database.database,
    emailAddress: {
      sendSignupEmailAddressVerificationCodeEmail: send(
        "sendSignupEmailAddressVerificationCodeEmail"
      ),
      sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send(
        "sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail"
      ),
      sendIdentityVerificationEmailCode: send("sendIdentityVerificationEmailCode"),
      ...(notices && {
        sendSignedInNotificationEmail: send("sendSignedInNotificationEmail"),
        sendEmailAddressUpdatedNotificationEmail: send("sendEmailAddressUpdatedNotificationEmail")
      })
    },
    password: getMethod("password", {
      sendPasswordResetEmailCodeEmail: send("sendPasswordResetEmailCodeEmail"),
      ...(notices && { sendPasswordUpdatedEmail: send("sendPasswordUpdatedEmail") })
    }),
    passkey: getMethod(
      "passkey",
      notices
        ? {
            sendPasskeyRegisteredNotificationEmail: send("sendPasskeyRegisteredNotificationEmail"),
            sendPasskeyDeletedNotificationEmail: send("sendPasskeyDeletedNotificationEmail")
          }
        : {}
    ),
    signinCode: getMethod("signinCode", { sendSigninEmailCode: send("sendSigninEmailCode") })
  })

  function openBrowser({ baseURL = origin, headers = {} }: BrowserOptions = {}): Browser {
    const cookies = new Map<string, string>()

    function getHeaders(): Record<string, string> {
      return {
        "Sec-Fetch-Site": "same-origin",
        Cookie: Array.from(cookies, ([name, value]) => `${name}=${value}`).join("; "),
        ...headers
      }
    }

    const client = createAuthClient({
      baseURL,
      basePath: options.basePath,
      async fetch(url, init) {
        const request = new Request(url, {
          ...init,
          headers: { ...(init.headers as Record<string, string>), ...getHeaders() }
        })

        const response = await auth.handleRequest({ request })
        browser.setCookies = response.headers.getSetCookie()

        for (const cookie of browser.setCookies) {
          const [pair] = cookie.split("; ")
          const name = pair!.slice(0, pair!.indexOf("="))

          if (cookie.includes("Max-Age=0;")) {
            cookies.delete(name)
          } else {
            cookies.set(name, pair!.slice(name.length + 1))
          }
        }

        return response
      }
    })

    const browser: Browser = {
      cookies,
      setCookies: [],
      sendAction: (action, ...values) => client.sendAction(action, ...values),
      async run(action, values) {
        const result = await client.sendAction(action, ...([values] as any))
        return result.ok ? "ok" : result.errorCode
      },
      openPage: () => new Request(baseURL, { headers: getHeaders() })
    }

    return browser
  }

  return {
    auth,
    database,
    emails,
    failingEmails,
    logs,
    openBrowser,
    lastCode(type) {
      const email = emails.findLast((email) => email.type === type)

      if (email?.value === undefined) {
        throw new Error(`no ${type} was sent`)
      }

      return email.value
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

export async function signUp(
  app: TestApp,
  browser: Browser,
  options: { emailAddress?: string; password?: string | null; passkey?: TestPasskey } = {}
): Promise<string> {
  const { emailAddress = "user@example.com", passkey } = options
  await verifySignupEmailAddress(app, browser, emailAddress)

  if (passkey !== undefined) {
    await expectOk(
      browser.run("set_signup_passkey_webauthn_credential", passkey.createCredential())
    )

    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "My passkey" }))
  } else if (options.password === null) {
    await expectOk(browser.run("complete_signup_without_passkey_registration"))
  } else {
    await expectOk(browser.run("set_signup_password", { password: options.password ?? password }))
  }

  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  return authSession.userId
}

export async function verifyIdentityWithEmailCode(app: TestApp, browser: Browser): Promise<void> {
  await expectOk(browser.run("issue_identity_verification_email_code"))

  await expectOk(
    browser.run("verify_identity_verification_email_code", {
      emailCode: app.lastCode("sendIdentityVerificationEmailCode")
    })
  )
}

export async function signIdentityVerification(
  app: TestApp,
  browser: Browser,
  passkey: TestPasskey
): Promise<ReturnType<TestPasskey["sign"]>> {
  const { identityVerificationSession } =
    await app.auth.validateRequestIdentityVerificationSessionToken(browser.openPage())

  return passkey.sign(identityVerificationSession.passkeyVerificationChallenge)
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
    browser.run("set_passkey_registration_passkey_webauthn_credential", passkey.createCredential())
  )

  await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName }))
  const { authSession } = await app.auth.validateRequestAuthSessionToken(browser.openPage())
  const passkeys = await app.auth.getUserPasskeys(authSession.userId)

  return passkeys.find(
    ({ webauthnCredentialId }) =>
      Buffer.from(webauthnCredentialId).toString("base64") === passkey.credentialId
  )!.id
}

export async function expectOk(result: Promise<string>): Promise<void> {
  const value = await result

  if (value !== "ok") {
    throw new Error(`expected the action to succeed, got ${value}`)
  }
}
