import { describe, expect, test } from "vitest"
import type { IdOption } from "../src/ids"
import { getAuthDatabase } from "../src/server"
import {
  type Browser,
  createPasskeyRegistrationCredential,
  createTestApp,
  expectOk,
  generateRecoveryCodes,
  getUserId,
  password,
  registerAccountRecoveryPasskey,
  registerPasskey,
  signIdentityVerification,
  signUp,
  type TestApp,
  type TestAppOptions,
  updatePasskeyOnly,
  verifyIdentityWithEmailCode,
  verifySignupEmailAddress
} from "./helpers/app"
import { createDrizzlePostgresDatabase, createSQLiteDatabase } from "./helpers/databases"
import { createDocumentDatabase } from "./helpers/document_database"
import { createPasskey, type TestPasskey } from "./helpers/passkey"

const emailAddress = "user@example.com"
const toBase64 = (text: string) => Buffer.from(text).toString("base64")

const readHandle = (passkey: TestPasskey) =>
  Buffer.from(passkey.sign(new Uint8Array(32)).webauthnUserHandle!, "base64").toString()

async function signInWithPasskey(
  app: TestApp,
  passkey: TestPasskey,
  values: { webauthnUserHandle?: string } = {},
  browser: Browser = app.openBrowser()
) {
  const { id: passkeySigninAttemptId, challenge } = await app.auth.createPasskeySigninAttempt()

  return await browser.run("verify_passkey_signin_webauthn_signature", {
    passkeySigninAttemptId,
    ...passkey.sign(challenge),
    ...values
  })
}

const deletePasskey = async (app: TestApp, browser: Browser, passkeyId: string) => {
  await expectOk(browser.run("start_passkey_deletion", { passkeyId }))
  await verifyIdentityWithEmailCode(app, browser)
  return await browser.run("confirm_passkey_deletion")
}

const generated: { name: string; options: TestAppOptions }[] = [
  { name: "integers on SQLite", options: { id: "integer", createDatabase: createSQLiteDatabase } },
  {
    name: "integers on Postgres",
    options: { id: { user: "integer" }, createDatabase: createDrizzlePostgresDatabase }
  },
  {
    name: "UUIDs on Postgres",
    options: { id: "uuid", createDatabase: createDrizzlePostgresDatabase }
  },
  {
    name: "integers in documents",
    options: { id: "integer", createDatabase: createDocumentDatabase }
  }
]

describe.each(generated)("when the database makes the user IDs, with $name", ({ options }) => {
  test("every passkey of a user has the value that signing up started with", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    await verifySignupEmailAddress(app, browser, emailAddress)

    const { signupSession } = await app.auth.validateRequestSignupSessionToken(browser.openPage())
    // It isn't an ID, so an app can't take it for one.
    expect(signupSession.targetUserId).toBeNull()
    expect(signupSession.webauthnUserHandle).toMatch(/^[a-z0-9]{16}$/)
    const handle = signupSession.webauthnUserHandle

    const first = createPasskey()

    const credential = first.createCredential(signupSession.passkeyRegistrationChallenge!, {
      userHandle: handle
    })

    await expectOk(browser.run("set_signup_passkey_webauthn_credential", credential))
    await expectOk(browser.run("set_signup_passkey_name", { passkeyName: "First" }))
    const userId = await getUserId(app, browser)
    expect(userId).not.toBe(handle)

    const second = createPasskey()
    await registerPasskey(app, browser, second, "Second")
    expect(readHandle(second)).toBe(handle)

    expect(await app.auth.getUserPasskeys(userId)).toMatchObject([
      { userId, webauthnUserHandle: handle },
      { userId, webauthnUserHandle: handle }
    ])

    for (const passkey of [first, second]) {
      const visitor = app.openBrowser()
      expect(await signInWithPasskey(app, passkey, {}, visitor)).toBe("ok")
      expect(await getUserId(app, visitor)).toBe(userId)
    }

    await app.database.close()
  })

  test("another user's value isn't accepted", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    const passkey = createPasskey()
    await signUp(app, browser, { passkey })
    const otherPasskey = createPasskey()

    const otherUserId = await signUp(app, app.openBrowser(), {
      emailAddress: "other@example.com",
      passkey: otherPasskey
    })

    for (const value of [readHandle(otherPasskey), otherUserId, "", `${readHandle(passkey)}a`]) {
      expect(await signInWithPasskey(app, passkey, { webauthnUserHandle: toBase64(value) })).toBe(
        "passkey_not_found"
      )
    }

    // Nobody has said who they are yet, so the browser always sends it.
    await expect(
      signInWithPasskey(app, passkey, { webauthnUserHandle: undefined } as never)
    ).rejects.toThrow("400")

    await expectOk(browser.run("start_account_deletion"))
    const action = "verify_identity_verification_passkey_webauthn_signature"
    const signature = await signIdentityVerification(app, browser, passkey)

    expect(
      await browser.run(action, {
        ...signature,
        webauthnUserHandle: toBase64(readHandle(otherPasskey))
      })
    ).toBe("user_mismatch")

    // Security keys leave it out when the page asks for certain credentials.
    await expectOk(browser.run(action, { ...signature, webauthnUserHandle: undefined }))
    await app.database.close()
  })

  test("two first passkeys at once can't have different values", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const otherBrowser = app.openBrowser()
    await expectOk(otherBrowser.run("sign_in", { emailAddress, password }))
    const passkeys = [createPasskey(), createPasskey()] as const
    const browsers = [browser, otherBrowser] as const

    for (const [index, current] of browsers.entries()) {
      await expectOk(current.run("start_passkey_registration"))
      await verifyIdentityWithEmailCode(app, current)
      const credential = await createPasskeyRegistrationCredential(app, current, passkeys[index])

      await expectOk(
        current.run("set_passkey_registration_passkey_webauthn_credential", credential)
      )
    }

    expect(readHandle(passkeys[0])).not.toBe(readHandle(passkeys[1]))

    const results = await Promise.all(
      browsers.map((current) =>
        current.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" })
      )
    )

    expect(results.filter((result) => result === "ok")).toHaveLength(1)
    expect(results).not.toContain("unexpected_error")
    const winner = results.indexOf("ok")
    const [saved, ...others] = await app.auth.getUserPasskeys(userId)
    expect(others).toEqual([])
    expect(saved!.webauthnUserHandle).toBe(readHandle(passkeys[winner]!))
    expect(await signInWithPasskey(app, passkeys[winner]!)).toBe("ok")
    expect(await signInWithPasskey(app, passkeys[1 - winner]!)).toBe("passkey_not_found")

    // Starting again uses the one that is there now.
    const third = createPasskey()
    await registerPasskey(app, browsers[1 - winner]!, third)
    expect(readHandle(third)).toBe(saved!.webauthnUserHandle)
    await app.database.close()
  })

  // Such as after a switch from { type: "uuid", generate } to "uuid" on Postgres.
  test("a passkey without a value stands for the user ID, and none with another is saved", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    await registerPasskey(app, browser, createPasskey())
    const passkeys = await app.auth.getUserPasskeys(userId)
    await expectOk(browser.run("start_passkey_registration"))
    await verifyIdentityWithEmailCode(app, browser)
    const credential = await createPasskeyRegistrationCredential(app, browser, createPasskey())
    await expectOk(browser.run("set_passkey_registration_passkey_webauthn_credential", credential))

    // The other passkey was saved while this registration was open.
    await getAuthDatabase({ database: app.database.database } as never).update("passkey", {
      where: { userId },
      set: { webauthnUserHandle: null }
    })

    expect(
      await browser.run("set_passkey_registration_passkey_name", { passkeyName: "Laptop" })
    ).not.toBe("ok")

    expect(await app.auth.getUserPasskeys(userId)).toHaveLength(passkeys.length)
    // Starting again uses the user ID, like the one that is there.
    const next = createPasskey()
    await registerPasskey(app, browser, next)
    expect(readHandle(next)).toBe(userId)
    await app.database.close()
  })

  test("deleting the last one allows a new value", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    const userId = await signUp(app, browser)
    const [first, second, third] = [createPasskey(), createPasskey(), createPasskey()]
    const firstId = await registerPasskey(app, browser, first)
    const secondId = await registerPasskey(app, browser, second)
    expect(await deletePasskey(app, browser, firstId)).toBe("ok")
    expect(await signInWithPasskey(app, first)).toBe("passkey_not_found")
    expect(await signInWithPasskey(app, second)).toBe("ok")

    expect(await deletePasskey(app, browser, secondId)).toBe("ok")
    expect(await app.auth.getUserPasskeyCount(userId)).toBe(0)
    await registerPasskey(app, browser, third)
    expect(readHandle(third)).not.toBe(readHandle(second))
    expect(await signInWithPasskey(app, third)).toBe("ok")
    expect(await signInWithPasskey(app, second)).toBe("passkey_not_found")
    await app.database.close()
  })

  test("recovering an account keeps the value", async () => {
    const app = await createTestApp({ ...options, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const passkey = createPasskey()
    const userId = await signUp(app, browser, { passkey })
    const [recoveryCode] = await generateRecoveryCodes(app, browser, passkey)
    await updatePasskeyOnly(app, browser, passkey, true)

    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCode! }))

    const { accountRecoverySession } = await app.auth.validateRequestAccountRecoverySessionToken(
      visitor.openPage()
    )

    expect(accountRecoverySession.webauthnUserHandle).toBe(readHandle(passkey))
    const newPasskey = createPasskey()

    const credential = newPasskey.createCredential(
      accountRecoverySession.passkeyRegistrationChallenge!,
      { userHandle: accountRecoverySession.webauthnUserHandle }
    )

    await expectOk(visitor.run("set_account_recovery_passkey_webauthn_credential", credential))

    const { accountRecoverySession: session } =
      await app.auth.validateRequestAccountRecoverySessionToken(visitor.openPage())

    const { webauthnCredentialId: _, ...signature } = newPasskey.sign(
      session.passkeyVerificationChallenge
    )

    expect(
      await visitor.run("verify_account_recovery_passkey_webauthn_signature", {
        ...signature,
        webauthnUserHandle: toBase64(userId)
      })
    ).toBe("invalid_webauthn_authenticator_data")

    await expectOk(visitor.run("verify_account_recovery_passkey_webauthn_signature", signature))
    await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))

    expect(await app.auth.getUserPasskeys(userId)).toMatchObject([
      { name: "Phone", webauthnUserHandle: readHandle(passkey) }
    ])

    expect(await signInWithPasskey(app, newPasskey)).toBe("ok")
    expect(await signInWithPasskey(app, passkey)).toBe("passkey_not_found")
    await app.database.close()
  })

  test("recovering an account without any passkey left makes a new one", async () => {
    const app = await createTestApp({ ...options, allowPasskeyOnly: true })
    const browser = app.openBrowser()
    const passkey = createPasskey()
    const userId = await signUp(app, browser, { passkey })
    const [recoveryCode] = await generateRecoveryCodes(app, browser, passkey)
    await updatePasskeyOnly(app, browser, passkey, true)

    if (options.createDatabase === createDocumentDatabase) {
      await app.database.close()
      return
    }

    await app.database.query("DELETE FROM passkey")
    const visitor = app.openBrowser()
    await expectOk(visitor.run("start_account_recovery", { recoveryCode: recoveryCode! }))
    const newPasskey = createPasskey()
    await registerAccountRecoveryPasskey(app, visitor, newPasskey)
    await expectOk(visitor.run("set_account_recovery_passkey_name", { passkeyName: "Phone" }))

    expect(await app.auth.getUserPasskeys(userId)).toMatchObject([
      { webauthnUserHandle: readHandle(newPasskey) }
    ])

    expect(await signInWithPasskey(app, newPasskey)).toBe("ok")
    await app.database.close()
  })
})

let count = 0

describe.each<{ name: string; options: TestAppOptions }>([
  { name: "the default", options: {} },
  { name: "custom text", options: { id: () => `é_${(count += 1)}` } },
  { name: "UUIDs on SQLite", options: { id: "uuid" } },
  {
    name: "custom UUIDs on Postgres",
    options: {
      id: { type: "uuid", generate: () => crypto.randomUUID() } satisfies IdOption,
      createDatabase: createDrizzlePostgresDatabase
    }
  }
])("when the user ID is known, with $name", ({ options }) => {
  test("passkeys have the user ID, as they always did", async () => {
    const app = await createTestApp(options)
    const browser = app.openBrowser()
    const passkey = createPasskey()
    const userId = await signUp(app, browser, { passkey })
    expect(readHandle(passkey)).toBe(userId)
    const second = createPasskey()
    await registerPasskey(app, browser, second)
    expect(readHandle(second)).toBe(userId)

    expect(await app.auth.getUserPasskeys(userId)).toMatchObject([
      { webauthnUserHandle: userId },
      { webauthnUserHandle: userId }
    ])

    const columns = await app.database.query("SELECT * FROM passkey")
    expect(columns[0]).not.toHaveProperty("webauthn_user_handle")
    expect(await signInWithPasskey(app, passkey)).toBe("ok")

    // Apps from before this was sent still work.
    expect(await signInWithPasskey(app, passkey, { webauthnUserHandle: undefined } as never)).toBe(
      "ok"
    )

    expect(await signInWithPasskey(app, passkey, { webauthnUserHandle: toBase64("other") })).toBe(
      "passkey_not_found"
    )

    await app.database.close()
  })
})

// The IDs stay the same, and only who makes the next one changes.
test("passkeys from before the database made the UUIDs keep the user ID", async () => {
  const uuids: IdOption = { type: "uuid", generate: () => crypto.randomUUID() }

  const before = await createTestApp({
    id: uuids,
    createDatabase: createDrizzlePostgresDatabase
  })

  const passkey = createPasskey()
  const userId = await signUp(before, before.openBrowser(), { passkey })
  await before.database.query("ALTER TABLE passkey ADD COLUMN webauthn_user_handle TEXT")

  await before.database.query(
    "ALTER TABLE verification ALTER COLUMN id SET DEFAULT gen_random_uuid(), ALTER COLUMN id SET NOT NULL"
  )

  for (const table of ["user", "session", "passkey"]) {
    await before.database.query(
      `ALTER TABLE ${table} ALTER COLUMN id SET DEFAULT gen_random_uuid()`
    )
  }

  const { db } = before.database.database as { db: unknown }

  const after = await createTestApp({
    createDatabase: async () => ({ ...before.database, database: { db, id: "uuid" } as never })
  })

  const browser = after.openBrowser()
  expect(await signInWithPasskey(after, passkey, {}, browser)).toBe("ok")
  expect(await getUserId(after, browser)).toBe(userId)
  const second = createPasskey()
  await registerPasskey(after, browser, second)
  expect(readHandle(second)).toBe(userId)
  expect(await signInWithPasskey(after, second)).toBe("ok")
  await after.database.close()
})
