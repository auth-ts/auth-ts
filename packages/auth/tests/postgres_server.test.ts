import { afterEach, describe, expect, onTestFinished, test } from "vitest"
import { type DatabaseAdapter, parent, type Step } from "../src/adapters"
import type { IdOption } from "../src/ids"
import { DatabaseLimit } from "../src/ratelimit"
import { testAdapter, testFlagColumns } from "./helpers/adapter_tests"
import {
  copyBrowser,
  createPasskeyRegistrationCredential,
  createTestApp,
  expectOk,
  getUserId,
  minute,
  password,
  signInWithOAuth,
  signInWithPasskey,
  signUp,
  type TestAppOptions,
  verifyIdentityWithEmailCode,
  verifyIdentityWithOAuth
} from "./helpers/app"
import type { SchemaConfig } from "./helpers/databases"
import { createText, testIds } from "./helpers/id_tests"
import { createPasskey } from "./helpers/passkey"
import { nameIds, toNamedId } from "./helpers/named_ids"
import {
  createPostgresServerDatabase,
  type PostgresServerDatabase,
  postgresURL
} from "./helpers/postgres_server"
import { testReferences } from "./helpers/reference_tests"

const everything: SchemaConfig = {
  authMethods: { password: true, passkey: true, signinCode: true, oauth: true },
  passkeyOnly: true,
  twoFactor: true,
  twoFactorTOTP: true,
  emailAddress: true,
  phoneNumber: true,
  username: true,
  ipCountry: true,
  rateLimitsInDatabase: true
}

const emailAddress = "user@example.com"
const times = { createdAt: new Date(1), updatedAt: new Date(1) }

describe.runIf(postgresURL !== undefined)("on a Postgres server", () => {
  describe("every adapter", () => {
    testAdapter(() => createPostgresServerDatabase(everything))
  })

  describe("columns of flags with prepared statements", () => {
    testFlagColumns("BOOLEAN", async (config) => {
      const database = await createPostgresServerDatabase(config, true)

      return {
        ...database,
        async close() {
          const [row] = await database.query(
            "SELECT MAX(GENERIC_PLANS + CUSTOM_PLANS) AS count FROM PG_PREPARED_STATEMENTS"
          )

          await database.close()
          expect(Number(row!.count)).toBeGreaterThan(5)
        }
      }
    })
  })

  describe("references", () => {
    testReferences(() => createPostgresServerDatabase(everything))
  })

  describe.each<{ ids: "integer" | "uuid" | "text"; id: IdOption }>([
    { ids: "integer", id: "integer" },
    { ids: "uuid", id: "uuid" },
    { ids: "text", id: createText }
  ])("IDs: $ids", ({ ids, id }) => {
    testIds((id) => createPostgresServerDatabase({ ...everything, id }), ids, id)
  })

  describe("transactions on different connections", () => {
    let opened: PostgresServerDatabase | null = null

    afterEach(async () => {
      await opened?.close()
      opened = null
    })

    async function open() {
      opened = await createPostgresServerDatabase(everything)
      const { database, connect, ids, acceptOwnIds, whileWriting, waitForBlocked } = opened
      const { storage } = ids.user
      await acceptOwnIds()

      const named = {
        database: nameIds(database, storage),
        connect: () => nameIds(connect(), storage),
        toId: (name: string) => toNamedId(name, storage),
        whileWriting,
        waitForBlocked
      }

      await named.database.insert("user", { values: { id: "a", ...times } })
      return named
    }

    const createVerification = (id: string, expiresAt = new Date(100)): Step => ({
      insert: "verification",
      values: { id, action: "signup", ...times, expiresAt }
    })

    const createSession = (id: string, userId: string): Step => ({
      insert: "session",
      from: { table: "user", where: { id: userId } },
      values: {
        id,
        userId: parent("id"),
        secretHash: new Uint8Array(1),
        ...times,
        expiresAt: new Date(100)
      }
    })

    const getIds = async (database: DatabaseAdapter, table: "session" | "user" | "verification") =>
      (await database.findMany(table, { where: {}, select: ["id"], orderBy: [["id", "asc"]] })).map(
        ({ id }) => id
      )

    test("an empty change waits for the others, and sees what they saved", async () => {
      const { database, connect, toId, whileWriting, waitForBlocked } = await open()

      const add = (database: DatabaseAdapter, id: string) =>
        database.transaction([
          { update: "user", where: { id: "a" }, set: {} },
          {
            insert: "verification",
            from: { table: "user", where: { id: "a" } },
            values: { id, action: "signup", ...times, expiresAt: new Date(100) },
            when: [{ count: "verification", where: {}, lt: 2 }],
            result: "count"
          }
        ])

      let waiting: ReturnType<typeof add>[] = []

      // It changes the user first, and saves the first verification when the others already wait.
      await whileWriting(
        `UPDATE "user" SET name = 'Ada' WHERE id = '${toId("a")}';
        INSERT INTO verification (id, action, created_at, updated_at, expires_at)
        VALUES ('${toId("first")}', 'signup', now(), now(), now())`,
        async () => {
          waiting = ["1", "2", "3"].map((id) => add(connect(), id))
          await waitForBlocked(3)
        }
      )

      const counts = (await Promise.all(waiting)).map(([, count]) => count)
      expect(counts.toSorted()).toEqual([0, 0, 1])
      expect(await getIds(database, "verification")).toHaveLength(2)
    })

    test("an empty change with a method waits too", async () => {
      const { connect, toId, whileWriting, waitForBlocked } = await open()
      let updated: Promise<number> | null = null

      await whileWriting(`DELETE FROM "user" WHERE id = '${toId("a")}'`, async () => {
        updated = connect().update("user", { where: { id: "a" }, set: {} })
        await waitForBlocked()
      })

      expect(await updated).toBe(0)
    })

    test("a session waits for the deletion of its user, and isn't saved", async () => {
      const { database, connect, toId, whileWriting, waitForBlocked } = await open()
      let created: Promise<unknown> | null = null

      await whileWriting(`DELETE FROM "user" WHERE id = '${toId("a")}'`, async () => {
        created = connect().transaction([createSession("1", "a")])
        await waitForBlocked()
      })

      // It found the user, who is gone when it's saved. So it runs again, and finds nobody.
      expect(await created).toEqual([undefined])
      expect(await getIds(database, "session")).toEqual([])
      expect(await getIds(database, "user")).toEqual([])
    })

    test("a deletion waits for a new session, and removes it too", async () => {
      const { database, connect, toId, whileWriting, waitForBlocked } = await open()
      let deleted: Promise<unknown> | null = null

      await whileWriting(
        `INSERT INTO session (id, user_id, secret_hash, created_at, updated_at, expires_at)
        VALUES ('${toId("1")}', '${toId("a")}', '', now(), now(), now())`,
        async () => {
          deleted = connect().transaction([
            { delete: "session", where: { userId: "a" } },
            { delete: "user", where: { id: "a" }, result: "count" }
          ])

          await waitForBlocked()
        }
      )

      expect(await deleted).toEqual([undefined, 1])
      expect(await getIds(database, "session")).toEqual([])
      expect(await getIds(database, "user")).toEqual([])
    })

    test("only one of several takes a record", async () => {
      const { database, connect } = await open()
      const connections = Array.from({ length: 5 }, connect)

      for (let round = 0; round < 10; round++) {
        await database.transaction([createVerification("code")])

        const counts = await Promise.all(
          connections.map((connection) =>
            connection.delete("verification", { where: { id: "code" } })
          )
        )

        expect(counts.toSorted()).toEqual([0, 0, 0, 0, 1])
      }
    })

    test("a limit counts requests that arrive together", async () => {
      const { connect } = await open()

      const limits = Array.from(
        { length: 5 },
        () => new DatabaseLimit(connect(), "test", 7, minute)
      )

      const results = await Promise.all(
        Array.from({ length: 40 }, (_, index) => limits[index % 5]!.consume("a"))
      )

      expect(results.filter(Boolean)).toHaveLength(7)
    })

    test("a cleanup leaves out what is being changed, without waiting", async () => {
      const { database, connect, toId, whileWriting } = await open()

      await database.transaction([
        ...["1", "2", "3"].map((id) => createVerification(id, new Date(1))),
        createVerification("new")
      ])

      const where = { expiresAt: { lte: new Date(1) } }

      await whileWriting(
        `UPDATE verification SET identifier = 'b' WHERE id = '${toId("2")}'`,
        async () => {
          // It would wait here forever otherwise.
          const cleanup = { delete: "verification", where, cleanup: true } as const
          expect(await connect().transaction([cleanup])).toEqual([undefined])
          expect(await getIds(database, "verification")).toEqual(["2", "new"])
          expect(await connect().delete("verification", { where, cleanup: true })).toBe(0)
        }
      )

      expect(await getIds(database, "verification")).toEqual(["2", "new"])
      await database.delete("verification", { where, cleanup: true })
      expect(await getIds(database, "verification")).toEqual(["new"])
    })
  })

  describe.each<{ name: string; id: IdOption | undefined }>([
    { name: "random", id: undefined },
    { name: "integer", id: "integer" }
  ])("requests on different connections, IDs: $name", ({ id }) => {
    const createApp = (options: TestAppOptions) =>
      createTestApp({
        id,
        rateLimit: false,
        async createDatabase(config) {
          const database = await createPostgresServerDatabase(config)
          onTestFinished(() => database.close())
          return database
        },
        ...options
      })

    test("a code signs in once", async () => {
      const app = await createApp({})
      await signUp(app, app.openBrowser())

      for (let round = 1; round <= 5; round++) {
        const browser = app.openBrowser()
        await expectOk(browser.run("start_email_code_signin", { emailAddress }))
        const emailCode = app.lastCode("sendSigninEmailCode")

        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            browser.run("verify_email_code_signin_email_code", { emailCode })
          )
        )

        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        expect(results).not.toContain("unexpected_error")
        expect(await app.database.count("session")).toBe(round + 1)
      }
    })

    test.each([
      { column: "passkey_only", password: "passkey_required", emailCode: "conflict" },
      { column: "two_factor_enabled", password: "two_factor_required", emailCode: "ok" }
    ])("signing in waits for a change of $column by an app with the option", async (expected) => {
      let server: PostgresServerDatabase | null = null

      const app = await createApp({
        async createDatabase(config) {
          server = await createPostgresServerDatabase({
            ...config,
            passkeyOnly: true,
            twoFactor: true
          })

          const { close } = server
          onTestFinished(() => close())
          return server
        }
      })

      const { whileWriting, waitForBlocked } = server!
      await signUp(app, app.openBrowser())
      const browser = app.openBrowser()
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      let results: Promise<string[]> | null = null

      await whileWriting(
        `UPDATE "user" SET ${expected.column} = true; DELETE FROM session`,
        async () => {
          results = Promise.all([
            app.openBrowser().run("sign_in", { emailAddress, password }),
            browser.run("verify_email_code_signin_email_code", { emailCode })
          ])

          await waitForBlocked(2)
        }
      )

      expect(await results).toEqual([expected.password, expected.emailCode])
      expect(await app.database.count("session")).toBe(expected.emailCode === "ok" ? 1 : 0)
    })

    test("one account can sign in many times at once", async () => {
      const app = await createApp({})
      await signUp(app, app.openBrowser())

      const signins = Array.from({ length: 20 }, () =>
        app.openBrowser().run("sign_in", { emailAddress, password })
      )

      expect(new Set(await Promise.all(signins))).toEqual(new Set(["ok"]))
      expect(await app.database.count("session")).toBe(21)
    })

    test("the columns can be added and dropped while people sign in", async () => {
      let server: PostgresServerDatabase | null = null

      const app = await createApp({
        async createDatabase(config) {
          server = await createPostgresServerDatabase(config, true)
          const { close } = server
          onTestFinished(() => close())
          return server
        }
      })

      const people = ["ada", "bob", "eve"].map((name) => `${name}@example.com`)

      for (const emailAddress of people) {
        await signUp(app, app.openBrowser(), { emailAddress })
      }

      let isChanging = true

      const signIn = async (emailAddress: string) => {
        const results: string[] = []

        while (isChanging) {
          results.push(await app.openBrowser().run("sign_in", { emailAddress, password }))
        }

        return results
      }

      const signins = people.map(signIn)

      try {
        for (let round = 0; round < 10; round++) {
          for (const change of ["ADD COLUMN $ BOOLEAN NOT NULL DEFAULT FALSE", "DROP COLUMN $"]) {
            for (const column of ["passkey_only", "two_factor_enabled"]) {
              await server!.query(`ALTER TABLE user ${change.replace("$", column)}`)
              await new Promise((resolve) => setTimeout(resolve, 5))
            }
          }
        }
      } finally {
        isChanging = false
      }

      const results = (await Promise.all(signins)).flat()
      expect(results.length).toBeGreaterThan(20)
      expect(new Set(results)).toEqual(new Set(["ok"]))
      expect(await app.database.count("session")).toBe(results.length + people.length)
    })

    test("copies of a passkey can't use the same counter", async () => {
      const app = await createApp({})
      const passkey = createPasskey()
      await signUp(app, app.openBrowser(), { passkey })

      for (let signCount = 1; signCount <= 5; signCount++) {
        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            signInWithPasskey(app, app.openBrowser(), passkey, { signCount })
          )
        )

        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        expect(results).not.toContain("unexpected_error")
        expect(await app.database.count("session")).toBe(signCount + 1)
      }
    })

    test("a request that doesn't count can't set the counter back", async () => {
      const app = await createApp({})

      for (let round = 0; round < 5; round++) {
        const passkey = createPasskey()
        const emailAddress = `user${round}@example.com`
        const userId = await signUp(app, app.openBrowser(), { emailAddress, passkey })

        const results = await Promise.all(
          [0, 0, 1, 0, 0].map((signCount) =>
            signInWithPasskey(app, app.openBrowser(), passkey, { signCount })
          )
        )

        expect(results[2]).toBe("ok")
        expect(results).not.toContain("unexpected_error")

        expect(
          await app.database.database.findOne("passkey", {
            where: { userId },
            select: ["signCount"]
          })
        ).toEqual({ signCount: 1 })
      }
    })

    test("a key can only be registered once", async () => {
      const app = await createApp({})

      for (let round = 0; round < 5; round++) {
        const { key } = createPasskey()

        const results = await Promise.all(
          Array.from({ length: 3 }, async (_, index) => {
            const browser = app.openBrowser()
            await signUp(app, browser, { emailAddress: `user${round}${index}@example.com` })
            await expectOk(browser.run("start_passkey_registration"))
            await verifyIdentityWithEmailCode(app, browser)

            const result = await browser.run(
              "set_passkey_registration_passkey_webauthn_credential",
              await createPasskeyRegistrationCredential(app, browser, createPasskey({ key }))
            )

            return { browser, result }
          })
        ).then((started) =>
          Promise.all(
            started.map(async ({ browser, result }) => {
              expect(result).toBe("ok")

              return await browser.run("set_passkey_registration_passkey_name", {
                passkeyName: "Laptop"
              })
            })
          )
        )

        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        expect(results).not.toContain("unexpected_error")
        expect(await app.database.count("passkey")).toBe(round + 1)
      }
    })

    test("signing in while the account is deleted leaves no session", async () => {
      const app = await createApp({})

      for (let round = 0; round < 5; round++) {
        const browser = app.openBrowser()
        await signUp(app, browser)
        await expectOk(browser.run("start_account_deletion"))
        await verifyIdentityWithEmailCode(app, browser)

        const [deleted, ...signedIn] = await Promise.all([
          browser.run("confirm_account_deletion"),
          ...Array.from({ length: 3 }, () =>
            app.openBrowser().run("sign_in", { emailAddress, password })
          )
        ])

        expect(deleted).toBe("ok")

        // Nobody is left to sign in, or the user was gone after the password was checked.
        for (const result of signedIn) {
          expect(["ok", "user_not_found", "unexpected_error"]).toContain(result)
        }

        for (const { type, message } of app.logs) {
          if (type === "action_internal_error") {
            expect(message).toMatch(/^failed to create session: Error: item (conflict|not found)$/)
          }
        }

        expect(await app.database.count("user")).toBe(0)
        expect(await app.database.count("session")).toBe(0)
      }
    })

    test("two removals at once leave a way to sign in", async () => {
      const app = await createApp({ methods: ["passkey", "oauth"], emailAddress: false })

      for (let round = 0; round < 5; round++) {
        const browser = app.openBrowser()
        const user = { id: `acme${round}`, emailAddress: null }
        expect(await signInWithOAuth(app, browser, user)).toBe("ok")
        const userId = await getUserId(app, browser)
        await expectOk(browser.run("start_passkey_registration"))
        expect(await verifyIdentityWithOAuth(app, browser, user)).toBe("ok")

        await expectOk(
          browser.run(
            "set_passkey_registration_passkey_webauthn_credential",
            await createPasskeyRegistrationCredential(app, browser, createPasskey())
          )
        )

        const passkeyName = "Laptop"
        await expectOk(browser.run("set_passkey_registration_passkey_name", { passkeyName }))
        const [passkey] = await app.auth.getUserPasskeys(userId)
        const passkeyId = passkey!.id
        const [account] = await app.auth.getUserOAuthAccounts(userId)
        const phone = app.openBrowser()
        expect(await signInWithOAuth(app, phone, user)).toBe("ok")
        const oauthAccountId = account!.id
        await expectOk(browser.run("start_oauth_account_disconnection", { oauthAccountId }))
        expect(await verifyIdentityWithOAuth(app, browser, user)).toBe("ok")
        await expectOk(phone.run("start_passkey_deletion", { passkeyId }))
        expect(await verifyIdentityWithOAuth(app, phone, user)).toBe("ok")

        const results = await Promise.all([
          browser.run("confirm_oauth_account_disconnection"),
          phone.run("confirm_passkey_deletion"),
          copyBrowser(app, phone).run("confirm_passkey_deletion")
        ])

        expect(results.filter((result) => result === "ok")).toHaveLength(1)
        expect(results).not.toContain("unexpected_error")

        const left =
          (await app.auth.getUserPasskeyCount(userId)) +
          (await app.auth.getUserOAuthAccounts(userId)).length

        expect(left).toBe(1)
      }
    })
  })
})
