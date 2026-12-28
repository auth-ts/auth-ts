import { describe, expect, test, vi } from "vitest"
import type { ActionName } from "../src/action_definitions"
import { getDisabledReason } from "../src/disabled_action"
import type { AuthOptions, LoggingOptions } from "../src/index"
import { createSharedServer } from "../src/server"
import { actions } from "./helpers/actions"
import {
  createTestApp,
  getPageSessionIds,
  type TestApp,
  type TestAppOptions,
  totpEncryptionKey
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"

async function createApp(
  environment: string | undefined,
  options: TestAppOptions = {}
): Promise<{ app: TestApp; messages: string[] }> {
  vi.stubEnv("NODE_ENV", environment)
  const messages: string[] = []
  vi.spyOn(console, "warn").mockImplementation((message: string) => void messages.push(message))
  return { app: await createTestApp({ methods: ["signinCode"], ...options }), messages }
}

// Every refused request gets the same answer, whatever is printed.
async function refuse(app: TestApp, action: string, values: object = {}): Promise<void> {
  const request = new Request("https://example.com/api/auth/action", {
    method: "POST",
    headers: { "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" },
    body: JSON.stringify({ action, values })
  })

  const response = await app.auth.handleRequest({ request })
  expect(response.status).toBe(400)
  expect(await response.text()).toBe("")
}

async function refuseEach(app: TestApp): Promise<void> {
  await refuse(app, "sign_in", { emailAddress: "user@example.com", password: "a" })
  await refuse(app, "sgin_in")
  await refuse(app, "start_email_code_signin", { emailAddress: 1 })
}

describe("during development", () => {
  test("says why an action was refused", async () => {
    const { app, messages } = await createApp("development")
    await refuseEach(app)

    expect(messages).toEqual([
      "[auth.ts] sign_in was refused because password isn't turned on.",
      '[auth.ts] "sgin_in" was refused because there\'s no action with that name.',
      "[auth.ts] start_email_code_signin was refused because emailAddress must be a string."
    ])

    expect(app.logs).toEqual([])
  })

  test("says which identifiers an action takes", async () => {
    const { app, messages } = await createApp("development", { methods: ["password"] })
    await refuse(app, "sign_in", { username: "ada", password: "a" })

    const { app: other, messages: otherMessages } = await createApp("development", {
      methods: ["password"],
      phoneNumber: true,
      username: true
    })

    await refuse(other, "sign_in", { password: "a" })

    expect([...messages, ...otherMessages]).toEqual([
      "[auth.ts] sign_in was refused because it takes only emailAddress, as a string.",
      "[auth.ts] sign_in was refused because it takes only one of emailAddress, phoneNumber, username, as a string."
    ])
  })

  test("says that a value can be null, which removes it", async () => {
    const { app, messages } = await createApp("development", {
      methods: ["password", "signinCode"],
      phoneNumber: true,
      username: true
    })

    const fields = {
      set_password_update_new_password: "newPassword",
      set_username_update_new_username: "newUsername",
      set_email_address_update_new_email_address: "newEmailAddress",
      set_phone_number_update_new_phone_number: "newPhoneNumber"
    }

    for (const [action, field] of Object.entries(fields)) {
      const sessionIds = getPageSessionIds(app.openBrowser())
      await refuse(app, action, { ...sessionIds, [field]: 1 })
      await refuse(app, action, sessionIds)
      const message = `[auth.ts] ${action} was refused because ${field} must be a string or null.`
      expect(messages.splice(0)).toEqual([message, message])

      // Nobody is signed in, but the value is accepted.
      const removal = await app.openBrowser().run(action as ActionName, { [field]: null } as never)
      expect(removal).toBe("invalid_session_token")
      expect(messages).toEqual([])
    }
  })

  test("says how to sign out another session on this device", async () => {
    for (const session of [undefined, { accountSwitching: false }]) {
      const { app, messages } = await createApp("development", { session })
      await refuse(app, "sign_out", { sessionId: "hunter2" })

      expect(messages).toEqual([
        "[auth.ts] sign_out was refused because sessionId needs session.accountSwitching set to true in createAuth."
      ])
    }

    const { app, messages } = await createApp("development", {
      session: { accountSwitching: true }
    })

    const result = await app.openBrowser().run("sign_out", { sessionId: "hunter2" })
    expect(result).toBe("session_not_found")
    expect(messages).toEqual([])
  })

  test.for<[logs: Partial<LoggingOptions>, messages: number, records: number]>([
    [{ actionResult: true }, 0, 3],
    [{ actionResult: false }, 0, 0],
    [{ requestEvent: true }, 3, 0]
  ])("reports each refusal at most once with %o", async ([logs, messageCount, recordCount]) => {
    const { app, messages } = await createApp("development", { logs })
    await refuseEach(app)
    expect(messages).toHaveLength(messageCount)

    expect(app.logs).toEqual(
      ["disabled_action", "unknown_action", "invalid_action_values"]
        .slice(0, recordCount)
        .map((reason) => ({
          type: "request_rejected",
          timestamp: expect.any(Number),
          requestId: expect.any(String),
          clientIPAddress: "",
          status: 400,
          reason
        }))
    )
  })

  test("an action name can't forge a line, control the terminal or fill it", async () => {
    const { app, messages } = await createApp("development")

    const names = [
      'a\n{"type":"action_success_result"}',
      "a\r\u001B[2J\u009B2J\u0007\u007F",
      "a\u2028b\u2029c\u202Ed\u0085e\uD800",
      "é😀",
      "__proto__",
      "",
      "a".repeat(10_000),
      "\u202E".repeat(5_000)
    ]

    for (const name of names) {
      await refuse(app, name)
    }

    expect(messages).toHaveLength(names.length)

    for (const message of messages) {
      expect(message).toMatch(/^\[auth\.ts\] ".*" (\(shortened\) )?was refused because [ -~]+$/)
      expect(message).toMatch(/^[ -~]+$/)
      expect(message.length).toBeLessThan(600)
    }

    expect(messages[0]).toContain('"a\\n{\\"type\\":\\"action_success_result\\"}"')
    expect(messages[6]).toContain(`"${"a".repeat(80)}" (shortened)`)
  })

  test("never prints what was submitted", async () => {
    const { app, messages } = await createApp("development", {
      methods: ["password", "passkey", "signinCode", "oauth"],
      allowPasskeyOnly: true,
      phoneNumber: true,
      username: true,
      session: { accountSwitching: true },
      applicationActions: ["a"],
      twoFactor: { methods: ["email_code", "phone_code", "totp"] }
    })

    const secret = "hunter2"
    const keys = ["emailAddress", "phoneNumber", "username", "password", "sessionId"]

    for (const { name } of actions) {
      const request = new Request("https://example.com/api/auth/action", {
        method: "POST",
        headers: { "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" },
        body: JSON.stringify({
          action: name,
          values: {
            ...Object.fromEntries(keys.map((key) => [key, [secret]])),
            [`${secret}\n`]: secret
          }
        })
      })

      await app.auth.handleRequest({ request })
    }

    expect(messages.length).toBeGreaterThan(30)
    expect(messages.join("\n")).not.toContain(secret)

    for (const message of messages) {
      expect(message).toMatch(/^\[auth\.ts\] [a-z_]+ was refused because [ -~]+\.$/)
      expect(message).not.toMatch(/isn't turned on|undefined/)
    }
  })
})

test.for(["production", "test", "", undefined, "Development"])(
  "prints nothing when NODE_ENV is %o",
  async (environment) => {
    const { app, messages } = await createApp(environment)
    await refuseEach(app)
    expect(messages).toEqual([])
    expect(app.logs).toEqual([])
  }
)

const send = async (): Promise<void> => {}

const emailAddress = {
  sendCode: send
}

const phoneNumber = {
  sendCode: send
}

const provider = {
  clientId: "a",
  clientSecret: "a",
  authorizationURL: "https://acme.test/authorize",
  tokenURL: "https://acme.test/token",
  scopes: [],
  getUser: async () => ({ id: "1", label: "a", emailAddress: null, emailAddressVerified: false })
}

const getReason = (options: object, action: ActionName): string | null =>
  getDisabledReason(
    createSharedServer({ database: new DocumentDatabase(), ...options } as unknown as AuthOptions),
    action
  )

test.for(["none", "without env"])("prints nothing when there is no process: %s", (kind) => {
  vi.stubGlobal("process", kind === "none" ? undefined : {})

  const { explainRejections } = createSharedServer({
    database: new DocumentDatabase(),
    oauth: { acme: provider }
  })

  expect(explainRejections).toBe(false)
})

const oauth = { acme: provider }
const password = {}
const signinCode = {}
const totp = { issuer: "Example", encryptionKey: totpEncryptionKey }
const off = { enabled: false }
const allMethods = "none of password, passkey and signinCode is turned on"

const twoFactor = { totp, emailAddress: true, phoneNumber: true }
const withTwoFactor = { emailAddress, phoneNumber, password: { ...password, twoFactor } }

const emailCheck =
  "it needs emailAddress, and password.twoFactor, or passkey, signinCode or oauth turned on, in createAuth"

// Each setup after the reason follows its advice, so the action has to be on there.
type Case = [action: ActionName, before: object, reason: string, ...after: object[]]

const cases: Case[] = [
  [
    "sign_in",
    { emailAddress, signinCode },
    "password isn't turned on",
    { emailAddress, signinCode, password }
  ],
  [
    "sign_in",
    { emailAddress, oauth, password: { ...password, ...off } },
    "password isn't turned on",
    { emailAddress, oauth, password }
  ],
  [
    "sign_in",
    { oauth },
    "password isn't turned on, and it also needs emailAddress or phoneNumber in createAuth",
    { oauth, password, emailAddress },
    { oauth, password, phoneNumber }
  ],
  [
    "start_oauth_signin",
    { emailAddress, password },
    "oauth isn't turned on",
    { emailAddress, password, oauth }
  ],
  [
    "start_signup",
    { emailAddress, oauth },
    allMethods,
    { emailAddress, oauth, password },
    { emailAddress, oauth, passkey: {} },
    { emailAddress, oauth, signinCode }
  ],
  [
    "start_signup",
    { oauth, passkey: {} },
    "it needs emailAddress or phoneNumber in createAuth",
    { oauth, passkey: {}, emailAddress },
    { oauth, passkey: {}, phoneNumber }
  ],
  // Turning an option off with false gets the same advice as leaving it out.
  [
    "sign_in",
    { emailAddress, signinCode, password: false },
    "password isn't turned on",
    withTwoFactor
  ],
  [
    "start_passkey_signin",
    { emailAddress, password, passkey: false },
    "passkey isn't turned on",
    { emailAddress, password, passkey: true }
  ],
  [
    "set_username",
    { emailAddress, password, username: false },
    "it needs username turned on in createAuth",
    { emailAddress, password, username: true }
  ],
  [
    "start_email_code_signin",
    { emailAddress, password, signinCode: false },
    "signinCode isn't turned on",
    { emailAddress, password, signinCode: true }
  ],
  [
    "start_email_code_signin",
    { emailAddress, password },
    "signinCode isn't turned on",
    { emailAddress, password, signinCode }
  ],
  [
    "start_email_code_signin",
    { emailAddress, password, signinCode: { ...signinCode, ...off } },
    "signinCode isn't turned on",
    { emailAddress, password, signinCode }
  ],
  [
    "start_email_code_signin",
    { emailAddress, phoneNumber, signinCode: { phoneNumber: true } },
    "it needs signinCode.emailAddress set to true in createAuth",
    { emailAddress, phoneNumber, signinCode }
  ],
  [
    "start_password_reset",
    { emailAddress, password: { reset: false } },
    "it needs password.reset turned on with emailAddress or phoneNumber in createAuth",
    { emailAddress, password: { reset: true } },
    { phoneNumber, password }
  ],
  [
    "verify_password_reset_phone_code",
    { emailAddress, phoneNumber, password: { reset: { emailAddress: true } } },
    "it needs password.reset turned on with phoneNumber in createAuth",
    { emailAddress, phoneNumber, password },
    { emailAddress, phoneNumber, password: { reset: { phoneNumber: true } } }
  ],
  [
    "start_passkey_only_update",
    { emailAddress, password },
    "passkey isn't turned on, and it also needs passkey.allowPasskeyOnly set to true in createAuth",
    { emailAddress, password, passkey: { allowPasskeyOnly: true } }
  ],
  [
    "start_passkey_only_update",
    { emailAddress, password, passkey: { allowPasskeyOnly: true, ...off } },
    "passkey isn't turned on",
    { emailAddress, password, passkey: { allowPasskeyOnly: true } }
  ],
  [
    "start_recovery_code_generation",
    { emailAddress, password, passkey: { allowPasskeyOnly: true, ...off } },
    "it needs password.twoFactor, or passkey turned on with allowPasskeyOnly set to true, in createAuth",
    { emailAddress, password, passkey: { allowPasskeyOnly: true } },
    withTwoFactor
  ],
  [
    "cancel_identity_verification",
    { emailAddress, password },
    "it needs password.twoFactor, or passkey, signinCode or oauth turned on, in createAuth",
    withTwoFactor,
    { emailAddress, password, passkey: {} },
    { emailAddress, password, signinCode },
    { emailAddress, password, oauth }
  ],
  [
    "issue_identity_verification_email_code",
    { emailAddress, password },
    emailCheck,
    { emailAddress, password: { ...password, twoFactor: { totp } } },
    { emailAddress, password, passkey: {} }
  ],
  [
    "issue_identity_verification_email_code",
    { phoneNumber, signinCode },
    emailCheck,
    withTwoFactor
  ],
  [
    "issue_identity_verification_phone_code",
    {
      emailAddress,
      phoneNumber,
      password: { twoFactor: { totp, identityVerification: { emailAddress: true } } }
    },
    "it needs password.twoFactor.identityVerification turned on with phoneNumber, or passkey, signinCode or oauth turned on, in createAuth",
    { emailAddress, phoneNumber, password: { twoFactor: { totp } } },
    {
      emailAddress,
      phoneNumber,
      password: { twoFactor: { totp, identityVerification: { phoneNumber: true } } }
    }
  ],
  [
    "verify_two_factor_verification_totp",
    { emailAddress, password },
    "it needs password.twoFactor.totp in createAuth",
    withTwoFactor
  ],
  [
    "start_two_factor_deletion",
    { emailAddress, password },
    "it needs password.twoFactor in createAuth",
    withTwoFactor
  ],
  [
    "start_two_factor_registration",
    { emailAddress, password: { ...password, twoFactor: { totp, ...off } } },
    "it needs password and password.twoFactor turned on in createAuth",
    withTwoFactor
  ],
  [
    "issue_two_factor_registration_email_code",
    { emailAddress, password: { ...password, twoFactor: { totp } } },
    "it needs password and password.twoFactor turned on with emailAddress set to true in createAuth",
    withTwoFactor
  ],
  [
    "set_username",
    { emailAddress, password },
    "it needs username turned on in createAuth",
    { emailAddress, password, username: {} }
  ],
  // Turned off gets the same advice as left out.
  ...[{}, { allowPasskeyOnly: false }].map((passkey): Case => [
    "start_passkey_only_update",
    { emailAddress, password, passkey },
    "it needs passkey.allowPasskeyOnly set to true in createAuth",
    { emailAddress, password, passkey: { allowPasskeyOnly: true } }
  ]),
  [
    "start_recovery_code_generation",
    { emailAddress, password, passkey: { allowPasskeyOnly: false } },
    "it needs password.twoFactor, or passkey turned on with allowPasskeyOnly set to true, in createAuth",
    { emailAddress, password, passkey: { allowPasskeyOnly: true } },
    withTwoFactor
  ],
  ...(["switch_account", "sign_out_all_accounts"] as const).flatMap((action) =>
    [{}, { session: {} }, { session: { accountSwitching: false } }].map((before): Case => [
      action,
      { oauth, ...before },
      "it needs session.accountSwitching set to true in createAuth",
      { oauth, session: { accountSwitching: true } }
    ])
  ),
  ...(["cancel_application_action", "verify_application_action_user_password"] as const).flatMap(
    (action) =>
      [{}, { applicationActions: [] }].map((before): Case => [
        action,
        { emailAddress, password, ...before },
        "it needs at least one action name added to applicationActions in createAuth",
        { emailAddress, password, applicationActions: ["a"] }
      ])
  )
]

test.for(cases)("explains why %s is off, case %$", ([action, before, reason, ...after]) => {
  expect(getReason(before, action)).toBe(reason)

  for (const options of after) {
    expect(getReason(options, action)).toBeNull()
  }
})

// With both, an action that takes either one would hide what is missing for the other.
test.each([{ emailAddress }, { phoneNumber }])(
  "only says to turn on the method if the app has everything else, with %o",
  (identifier) => {
    const setup = {
      ...identifier,
      oauth,
      password,
      passkey: { allowPasskeyOnly: true },
      signinCode,
      applicationActions: ["a"]
    }

    const withoutMethods = {
      ...setup,
      password: { ...password, ...off },
      passkey: { ...setup.passkey, ...off },
      signinCode: { ...signinCode, ...off }
    }

    const methodActions = actions.filter(
      ({ name, authMethods }) =>
        authMethods !== null && !authMethods.includes("oauth") && getReason(setup, name) === null
    )

    expect(methodActions.length).toBeGreaterThan(0)

    for (const { name, authMethods } of methodActions) {
      const [method] = authMethods!
      const reason = authMethods!.length === 1 ? `${method} isn't turned on` : allMethods
      expect(getReason(withoutMethods, name), name).toBe(reason)
    }
  }
)
