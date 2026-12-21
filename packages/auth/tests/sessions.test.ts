import { describe, expect, test } from "vitest"
import {
  type ActionInput,
  type ActionName,
  type SessionTokenKey,
  sessionTokenCookieNames
} from "../src/action_definitions"
import { ItemNotFoundError } from "../src/index"
import {
  type Browser,
  createTestApp,
  expectOk,
  newPassword,
  password,
  registerPasskey,
  signUp,
  type TestApp
} from "./helpers/app"
import { createPasskey } from "./helpers/passkey"

type Case = { [A in ActionName]: { sessions: SessionTokenKey[]; values: ActionInput<A> } }

const auth = "authSessionToken"
const signup = "signupSessionToken"
const identity = "identityVerificationSessionToken"
const passkey = createPasskey()
const signature = passkey.sign(new Uint8Array(32))
const emailAddress = "user@example.com"
const passkeyName = "Laptop"
const emailCode = "AAAAAAAA"
const verificationCode = "00000000"
const none = { sessions: [], values: {} }

// The sessions that each action checks, in the order it checks them.
const cases: Case = {
  start_signup: { sessions: [], values: { emailAddress } },
  cancel_signup: { sessions: [signup], values: {} },
  send_signup_email_address_verification_code: { sessions: [signup], values: {} },
  verify_signup_email_address_verification_code: {
    sessions: [signup],
    values: { verificationCode }
  },
  set_signup_password: { sessions: [signup], values: { password } },
  complete_signup_without_passkey_registration: { sessions: [signup], values: {} },
  set_signup_passkey_webauthn_credential: {
    sessions: [signup],
    values: passkey.createCredential()
  },
  set_signup_passkey_name: { sessions: [signup], values: { passkeyName } },
  sign_in: { sessions: [], values: { emailAddress, password } },
  sign_out: { sessions: [auth], values: {} },
  sign_out_all_devices: { sessions: [auth], values: {} },
  start_email_code_signin: { sessions: [], values: { emailAddress } },
  cancel_email_code_signin: { sessions: ["emailCodeSigninSessionToken"], values: {} },
  verify_email_code_signin_email_code: {
    sessions: ["emailCodeSigninSessionToken"],
    values: { emailCode }
  },
  start_passkey_signin: none,
  cancel_passkey_signin: { sessions: [], values: { passkeySigninAttemptId: "a" } },
  verify_passkey_signin_webauthn_signature: {
    sessions: [],
    values: { passkeySigninAttemptId: "a", ...signature }
  },
  get_webauthn_credential_ids: { sessions: [auth], values: {} },
  cancel_identity_verification: { sessions: [auth, identity], values: {} },
  verify_identity_verification_passkey_webauthn_signature: {
    sessions: [auth, identity],
    values: signature
  },
  issue_identity_verification_email_code: { sessions: [auth, identity], values: {} },
  revoke_identity_verification_email_code: { sessions: [auth, identity], values: {} },
  verify_identity_verification_email_code: {
    sessions: [auth, identity],
    values: { emailCode }
  },
  start_email_address_update: { sessions: [auth], values: {} },
  cancel_email_address_update: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: {}
  },
  verify_email_address_update_user_password: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { password }
  },
  set_email_address_update_new_email_address: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { newEmailAddress: "new@example.com" }
  },
  send_email_address_update_new_email_address_verification_code: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: {}
  },
  verify_email_address_update_new_email_address_verification_code: {
    sessions: [auth, "emailAddressUpdateSessionToken"],
    values: { verificationCode }
  },
  start_passkey_registration: { sessions: [auth], values: {} },
  cancel_passkey_registration: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: {}
  },
  set_passkey_registration_passkey_webauthn_credential: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: passkey.createCredential()
  },
  set_passkey_registration_passkey_name: {
    sessions: [auth, "passkeyRegistrationSessionToken"],
    values: { passkeyName }
  },
  start_passkey_deletion: { sessions: [auth], values: { passkeyId: "a" } },
  cancel_passkey_deletion: { sessions: [auth, "passkeyDeletionSessionToken"], values: {} },
  confirm_passkey_deletion: { sessions: [auth, "passkeyDeletionSessionToken"], values: {} },
  start_account_deletion: { sessions: [auth], values: {} },
  cancel_account_deletion: { sessions: [auth, "accountDeletionSessionToken"], values: {} },
  verify_account_deletion_user_password: {
    sessions: [auth, "accountDeletionSessionToken"],
    values: { password }
  },
  confirm_account_deletion: { sessions: [auth, "accountDeletionSessionToken"], values: {} },
  start_password_update: { sessions: [auth], values: {} },
  cancel_password_update: { sessions: [auth, "passwordUpdateSessionToken"], values: {} },
  verify_password_update_user_password: {
    sessions: [auth, "passwordUpdateSessionToken"],
    values: { password }
  },
  set_password_update_new_password: {
    sessions: [auth, "passwordUpdateSessionToken"],
    values: { newPassword }
  },
  start_password_reset: { sessions: [], values: { emailAddress } },
  cancel_password_reset: { sessions: ["passwordResetSessionToken"], values: {} },
  verify_password_reset_email_code: {
    sessions: ["passwordResetSessionToken"],
    values: { emailCode }
  },
  set_password_reset_new_password: {
    sessions: ["passwordResetSessionToken"],
    values: { newPassword }
  }
}

const actions = Object.entries(cases).map(([name, { sessions, values }]) => ({
  sessions,
  run: (browser: Browser) => browser.run(name as ActionName, values as never),
  name
}))

async function startEveryFlow(app: TestApp, emailAddress: string): Promise<Browser> {
  const browser = app.openBrowser()
  await signUp(app, browser, { emailAddress })
  const passkeyId = await registerPasskey(app, browser)
  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  await expectOk(browser.run("start_passkey_registration"))
  await expectOk(browser.run("start_email_address_update"))
  await expectOk(browser.run("start_account_deletion"))
  await expectOk(browser.run("start_password_update"))
  await expectOk(browser.run("start_password_reset", { emailAddress }))
  await expectOk(browser.run("start_email_code_signin", { emailAddress }))
  await expectOk(browser.run("start_signup", { emailAddress: `new-${emailAddress}` }))
  expect([...browser.cookies.keys()].sort()).toEqual(Object.values(sessionTokenCookieNames).sort())
  return browser
}

const otherToken = `a.${Buffer.alloc(32).toString("base64")}`

describe.each(actions.filter(({ sessions }) => sessions.length > 0))("$name", (action) => {
  test("refuses a session that is missing or made up", async () => {
    const app = await createTestApp()
    const browser = await startEveryFlow(app, emailAddress)
    const cookies = new Map(browser.cookies)

    for (const session of action.sessions) {
      const name = sessionTokenCookieNames[session]
      const [id] = cookies.get(name)!.split(".")
      const wrongSecret = `${id}.${Buffer.alloc(32).toString("base64")}`

      for (const token of [null, "", otherToken, wrongSecret]) {
        cookies.forEach((value, cookie) => browser.cookies.set(cookie, value))

        if (token === null) {
          browser.cookies.delete(name)
        } else {
          browser.cookies.set(name, token)
        }

        expect(await action.run(browser)).toBe(`invalid_${name}`)
        expect(browser.cookies.has(name)).toBe(false)
        expect(browser.cookies.has("auth_session_token")).toBe(session !== auth)
      }
    }
  })
})

const flowActions = actions.filter(({ sessions }) => sessions.length === 2)

test.each(flowActions)("$name refuses another user's session", async ({ sessions, run }) => {
  const app = await createTestApp()
  const browser = await startEveryFlow(app, emailAddress)
  const otherBrowser = await startEveryFlow(app, "other@example.com")
  const name = sessionTokenCookieNames[sessions[1]!]
  browser.cookies.set(name, otherBrowser.cookies.get(name)!)
  expect(await run(browser)).toBe("session_mismatch")
  expect(browser.cookies.has(name)).toBe(false)
  expect(browser.cookies.has("auth_session_token")).toBe(true)
})

test.each(actions)(
  "$name returns unexpected_error if the database fails",
  async ({ name, run }) => {
    const app = await createTestApp()
    const browser = await startEveryFlow(app, emailAddress)
    const cookies = new Map(browser.cookies)
    await app.database.close()
    expect(await run(browser)).toBe("unexpected_error")
    expect(browser.cookies).toEqual(cookies)
    expect(app.logs).toHaveLength(1)
    expect(app.logs[0]).toMatchObject({ type: "action_internal_error", action: name })
  }
)

// His basic example has no error code for these when another request gets there first.
const withoutConflict = [
  "verify_email_address_update_user_password",
  "verify_account_deletion_user_password",
  "cancel_password_update",
  "cancel_password_reset"
]

const repeatedActions = actions.filter(({ name }) => !withoutConflict.includes(name))

test.each(repeatedActions)("$name can be sent four times at once", async ({ run }) => {
  const app = await createTestApp()
  const browser = await startEveryFlow(app, emailAddress)
  const cookies = new Map(browser.cookies)

  const results = await Promise.all(
    Array.from({ length: 4 }, () => {
      const tab = app.openBrowser()
      cookies.forEach((value, name) => tab.cookies.set(name, value))
      return run(tab)
    })
  )

  expect(results).not.toContain("unexpected_error")
  expect(app.logs).toEqual([])
})

test("the functions for pages refuse a visitor without a session", async () => {
  const app = await createTestApp()
  const page = new Request("https://example.com/")

  const names = [
    "validateRequestAuthSessionToken",
    "validateRequestSignupSessionToken",
    "validateRequestEmailCodeSigninSessionToken",
    "validateRequestIdentityVerificationSessionToken",
    "validateRequestEmailAddressUpdateSessionToken",
    "validateRequestPasskeyRegistrationSessionToken",
    "validateRequestPasskeyDeletionSessionToken",
    "validateRequestAccountDeletionSessionToken",
    "validateRequestPasswordUpdateSessionToken",
    "validateRequestPasswordResetToken"
  ] as const

  for (const name of names) {
    await expect(app.auth[name](page)).rejects.toThrow(/^invalid /)
  }

  await expect(app.auth.getUser("a")).rejects.toThrow(ItemNotFoundError)

  await expect(app.auth.getEmailCodeSigninSessionUserEmailAddress("a")).rejects.toThrow(
    ItemNotFoundError
  )

  await expect(app.auth.getPasswordResetUserEmailAddress("a")).rejects.toThrow(ItemNotFoundError)
  expect(app.logs).toEqual([])
})

const lastActions = [
  "cancel_email_address_update",
  "cancel_passkey_registration",
  "cancel_passkey_deletion",
  "cancel_account_deletion",
  "confirm_passkey_deletion",
  "confirm_account_deletion",
  "set_password_update_new_password",
  "set_password_reset_new_password",
  "set_signup_password",
  "complete_signup_without_passkey_registration"
]

const finishingActions = actions.filter(({ name }) => lastActions.includes(name))

test.each(finishingActions)("$name succeeds once when sent four times at once", async ({ run }) => {
  const app = await createTestApp()
  const browser = await startEveryFlow(app, emailAddress)
  const tables = await app.database.tables()
  await app.database.query("UPDATE signup_session SET email_address_verified = 1")

  for (const table of tables) {
    if (/_(update|registration|deletion|reset)_session$/.test(table)) {
      await app.database.query(`UPDATE ${table} SET identity_verified = 1`)
    }
  }

  const results = await Promise.all(Array.from({ length: 4 }, () => run(browser)))
  expect(results.filter((result) => result === "ok")).toHaveLength(1)
  expect(results).not.toContain("unexpected_error")
})
