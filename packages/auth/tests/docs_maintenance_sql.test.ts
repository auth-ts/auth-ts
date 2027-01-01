import { openAsBlob, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { PGlite, types } from "@electric-sql/pglite"
import { afterEach, describe, expect, inject, test } from "vitest"
import type { Dialect } from "../src/database_names"
import { generateSQL, type SchemaOptions } from "../src/schema"
import type { SharedServer } from "../src/server"
import { generateTOTPCredential } from "../src/totp"
import { encryptTOTPCredential } from "../src/totp_key_encryption"
import { createPasskey, passkeyAlgorithms } from "./helpers/passkey"

const databaseMdx = readFileSync(
  new URL("../../../apps/docs/content/docs/database.mdx", import.meta.url),
  "utf8"
)

const algorithmsMdx = readFileSync(
  new URL("../../../apps/docs/content/docs/production/algorithms.mdx", import.meta.url),
  "utf8"
)

const twoFactorMdx = readFileSync(
  new URL("../../../apps/docs/content/docs/account/two-factor.mdx", import.meta.url),
  "utf8"
)

const fullSchemaOptions: Omit<SchemaOptions, "dialect"> = {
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

function getSection(mdx: string, heading: string): string {
  const escapedHeading = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = new RegExp(`^${escapedHeading}\\s*$`, "m").exec(mdx)

  if (match === null) {
    throw new Error(`Could not find heading ${JSON.stringify(heading)} in MDX`)
  }

  const start = match.index + match[0].length
  const nextHeading = /^#{1,6}\s/m.exec(mdx.slice(start))
  return nextHeading === null ? mdx.slice(start) : mdx.slice(start, start + nextHeading.index)
}

function extractSqlBlocks(section: string): string[] {
  const blocks: string[] = []
  const pattern = /^[ \t]*```sql\r?\n([\s\S]*?)^[ \t]*```/gm

  for (const match of section.matchAll(pattern)) {
    const raw = match[1]!
    const lines = raw.replace(/\r?\n$/, "").split(/\r?\n/)

    const indents = lines
      .filter((line) => line.trim().length > 0)
      .map((line) => line.match(/^[ \t]*/)?.[0].length ?? 0)

    const minIndent = indents.length > 0 ? Math.min(...indents) : 0

    blocks.push(
      lines
        .map((line) => line.slice(minIndent))
        .join("\n")
        .trim()
    )
  }

  return blocks
}

function adaptForDialect(sql: string, dialect: Dialect): string {
  return dialect === "postgresql"
    ? sql
        .replaceAll("CAST(unixepoch('subsec') * 1000 AS INTEGER)", "now()")
        .replaceAll("lower(hex(cose_public_key))", "encode(cose_public_key, 'hex')")
    : sql
}

interface SqlRunner {
  dialect: Dialect
  query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>
  exec(sql: string): Promise<void>
  close(): Promise<void>
}

const openRunners: SqlRunner[] = []

afterEach(async () => {
  while (openRunners.length > 0) {
    await openRunners.pop()!.close()
  }
})

type SqliteParam = string | number | Uint8Array | null

async function createRunner(dialect: Dialect): Promise<SqlRunner> {
  const schemaSQL = generateSQL({ ...fullSchemaOptions, dialect })

  if (dialect === "sqlite") {
    const client = new DatabaseSync(":memory:", { enableForeignKeyConstraints: true })
    client.exec(schemaSQL)

    const runner: SqlRunner = {
      dialect,
      async query(sql, params = []) {
        return client.prepare(sql).all(...(params as SqliteParam[])) as Record<string, unknown>[]
      },
      async exec(sql) {
        client.exec(sql)
      },
      async close() {
        client.close()
      }
    }

    openRunners.push(runner)
    return runner
  }

  const client = new PGlite({
    loadDataDir: await openAsBlob(inject("emptyPostgresFile")),
    parsers: { [types.INT8]: (value) => value }
  })

  await client.exec(schemaSQL)

  const runner: SqlRunner = {
    dialect,
    async query(sql, params = []) {
      let index = 0
      const pgSql = sql.replace(/\?/g, () => `$${++index}`)
      const result = await client.query<Record<string, unknown>>(pgSql, params)
      return result.rows
    },
    async exec(sql) {
      await client.exec(sql)
    },
    async close() {
      await client.close()
    }
  }

  openRunners.push(runner)
  return runner
}

const toDate = ({ dialect }: SqlRunner, time: number) =>
  dialect === "postgresql" ? new Date(time) : time

const sampleBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])

async function insertUser(
  runner: SqlRunner,
  user: {
    id: string
    emailAddress?: string | null
    phoneNumber?: string | null
    twoFactorEnabled?: number
    passkeyOnly?: number
    createdAt?: number
    updatedAt?: number
  }
): Promise<void> {
  await runner.query(
    'INSERT INTO "user" (id, email_address, phone_number, two_factor_enabled, passkey_only, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      user.id,
      user.emailAddress ?? null,
      user.phoneNumber ?? null,
      user.twoFactorEnabled ?? 0,
      user.passkeyOnly ?? 0,
      toDate(runner, user.createdAt ?? 1000),
      toDate(runner, user.updatedAt ?? 1000)
    ]
  )
}

async function insertSession(runner: SqlRunner, id: string, userId: string): Promise<void> {
  await runner.query(
    'INSERT INTO "session" (id, user_id, secret_hash, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, userId, sampleBytes, ...[1000, 1000, 9999999999999].map((time) => toDate(runner, time))]
  )
}

async function insertTwoFactor(
  runner: SqlRunner,
  row: { id: string; userId: string; method: string; key?: Uint8Array | null }
): Promise<void> {
  await runner.query(
    'INSERT INTO "two_factor" (id, user_id, method, key, created_at) VALUES (?, ?, ?, ?, ?)',
    [row.id, row.userId, row.method, row.key ?? null, toDate(runner, 1000)]
  )
}

async function insertRecoveryCode(
  runner: SqlRunner,
  id: string,
  userId: string,
  hashSeed: number
): Promise<void> {
  await runner.query(
    'INSERT INTO "recovery_code" (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)',
    [id, userId, new Uint8Array([hashSeed, 2, 3, 4]), toDate(runner, 1000)]
  )
}

async function insertVerification(
  runner: SqlRunner,
  row: { id: string; action: string; userId?: string | null; sessionId?: string | null }
): Promise<void> {
  await runner.query(
    'INSERT INTO "verification" (id, action, user_id, session_id, created_at, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      row.id,
      row.action,
      row.userId ?? null,
      row.sessionId ?? null,
      ...[1000, 1000, 9999999999999].map((time) => toDate(runner, time))
    ]
  )
}

const passkeyOnlySection = getSection(databaseMdx, "## Stop allowing passkey-only accounts")
const passkeyOnlyQuery = extractSqlBlocks(passkeyOnlySection)[0]!

const stopTwoFactorSection = getSection(databaseMdx, "## Stop using two-step verification")
const [findTwoFactorUsersQuery, disableTwoFactorSQL] = extractSqlBlocks(stopTwoFactorSection)

const removeOneMethodSection = getSection(databaseMdx, "### Remove only one method")
const singleMethodTwoFactorQuery = extractSqlBlocks(removeOneMethodSection)[0]!

const manualResetSection = getSection(twoFactorMdx, "## If they can't get a code")
const manualResetSQL = extractSqlBlocks(manualResetSection)[0]!

const turnOffRememberDeviceSection = getSection(twoFactorMdx, "### Turn it off again")
const deleteRememberedDevicesSQL = extractSqlBlocks(turnOffRememberDeviceSection)[0]!

const [countPasskeysQuery, findPasskeyOnlyQuery, findEd25519Query] = extractSqlBlocks(
  getSection(algorithmsMdx, "### Find old passkeys")
)

const countAuthenticatorAppsQuery = extractSqlBlocks(
  getSection(algorithmsMdx, "## Authenticator apps")
)[0]!

describe("documented SQL snippets are present in MDX", () => {
  test("extracts all five maintenance SQL snippets and the ones for Postgres", () => {
    expect(passkeyOnlyQuery).toContain('FROM "user"')
    expect(passkeyOnlyQuery).toContain("passkey_only")

    expect(findTwoFactorUsersQuery).toContain('FROM "user"')
    expect(findTwoFactorUsersQuery).toContain("two_factor_enabled")

    expect(disableTwoFactorSQL).toContain('UPDATE "user"')
    expect(disableTwoFactorSQL).toContain("DELETE FROM two_factor;")
    expect(stopTwoFactorSection).toContain("On Postgres, use `now()`")

    expect(singleMethodTwoFactorQuery).toContain("SELECT user_id FROM two_factor")
    expect(singleMethodTwoFactorQuery).toContain("method = 'email_code'")

    expect(manualResetSQL).toContain('UPDATE "user"')
    expect(manualResetSQL).toContain("DELETE FROM two_factor")
    expect(manualResetSQL).toContain("DELETE FROM recovery_code")
    expect(manualResetSQL).toContain("DELETE FROM verification")
    expect(manualResetSection).toContain("On Postgres, use `now()`")

    expect(deleteRememberedDevicesSQL).toBe(
      "DELETE FROM verification WHERE action = 'remembered_device'"
    )
  })
})

describe.each<Dialect>(["sqlite", "postgresql"])("documented maintenance SQL on %s", (dialect) => {
  test("1. finds passkey_only = true users", async () => {
    const runner = await createRunner(dialect)

    await insertUser(runner, { id: "user_passkey_1", passkeyOnly: 1 })
    await insertUser(runner, { id: "user_passkey_2", passkeyOnly: 1 })
    await insertUser(runner, { id: "user_regular", passkeyOnly: 0 })

    const rows = await runner.query(passkeyOnlyQuery)

    expect(rows.map((row) => String(row.id)).sort((a, b) => a.localeCompare(b))).toEqual([
      "user_passkey_1",
      "user_passkey_2"
    ])
  })

  test("2. turns off two_factor_enabled and deletes all two_factor rows", async () => {
    const runner = await createRunner(dialect)

    await insertUser(runner, {
      id: "user_2fa_1",
      emailAddress: "one@example.com",
      twoFactorEnabled: 1,
      updatedAt: 1000
    })

    await insertUser(runner, {
      id: "user_2fa_2",
      phoneNumber: "+14155550101",
      twoFactorEnabled: 1,
      updatedAt: 1000
    })

    await insertUser(runner, {
      id: "user_no_2fa",
      emailAddress: "plain@example.com",
      twoFactorEnabled: 0,
      updatedAt: 1000
    })

    await insertTwoFactor(runner, {
      id: "tf_1",
      userId: "user_2fa_1",
      method: "totp",
      key: sampleBytes
    })

    await insertTwoFactor(runner, {
      id: "tf_2",
      userId: "user_2fa_1",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_3",
      userId: "user_2fa_2",
      method: "phone_code"
    })

    const beforeRows = await runner.query(findTwoFactorUsersQuery!)

    expect(beforeRows.map((row) => String(row.id)).sort((a, b) => a.localeCompare(b))).toEqual([
      "user_2fa_1",
      "user_2fa_2"
    ])

    const before = Date.now() - 1
    await runner.exec(`BEGIN;\n${adaptForDialect(disableTwoFactorSQL!, dialect)}\nCOMMIT;`)
    const after = Date.now() + 1

    const afterEnabledRows = await runner.query(findTwoFactorUsersQuery!)
    expect(afterEnabledRows).toEqual([])

    const users = await runner.query(
      'SELECT id, two_factor_enabled, updated_at FROM "user" ORDER BY id'
    )

    expect(users).toHaveLength(3)

    for (const user of users) {
      expect(Boolean(user.two_factor_enabled)).toBe(false)

      if (user.id === "user_no_2fa") {
        expect(Number(user.updated_at)).toBe(1000)
      } else {
        expect(Number(user.updated_at)).toBeGreaterThanOrEqual(before)
        expect(Number(user.updated_at)).toBeLessThanOrEqual(after)
      }
    }

    const remainingTwoFactor = await runner.query('SELECT id FROM "two_factor"')
    expect(remainingTwoFactor).toEqual([])
  })

  test("3. finds single-method email_code 2FA users including users whose other method is unusable", async () => {
    const runner = await createRunner(dialect)

    await insertUser(runner, {
      id: "user_email_only",
      emailAddress: "only@example.com",
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_email_only",
      userId: "user_email_only",
      method: "email_code"
    })

    await insertUser(runner, {
      id: "user_email_and_totp",
      emailAddress: "totp@example.com",
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_et_1",
      userId: "user_email_and_totp",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_et_2",
      userId: "user_email_and_totp",
      method: "totp",
      key: sampleBytes
    })

    await insertUser(runner, {
      id: "user_email_and_null_totp",
      emailAddress: "nulltotp@example.com",
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_ent_1",
      userId: "user_email_and_null_totp",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_ent_2",
      userId: "user_email_and_null_totp",
      method: "totp",
      key: null
    })

    await insertUser(runner, {
      id: "user_email_and_phone",
      emailAddress: "phone@example.com",
      phoneNumber: "+14155550102",
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_ep_1",
      userId: "user_email_and_phone",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_ep_2",
      userId: "user_email_and_phone",
      method: "phone_code"
    })

    await insertUser(runner, {
      id: "user_email_and_null_phone",
      emailAddress: "nullphone@example.com",
      phoneNumber: null,
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_enp_1",
      userId: "user_email_and_null_phone",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_enp_2",
      userId: "user_email_and_null_phone",
      method: "phone_code"
    })

    await insertUser(runner, {
      id: "user_totp_only",
      emailAddress: "totponly@example.com",
      twoFactorEnabled: 1
    })

    await insertTwoFactor(runner, {
      id: "tf_totp_only",
      userId: "user_totp_only",
      method: "totp",
      key: sampleBytes
    })

    await insertUser(runner, {
      id: "user_no_2fa",
      emailAddress: "none@example.com",
      twoFactorEnabled: 0
    })

    const rows = await runner.query(singleMethodTwoFactorQuery)

    expect(rows.map((row) => String(row.user_id)).sort((a, b) => a.localeCompare(b))).toEqual([
      "user_email_and_null_phone",
      "user_email_and_null_totp",
      "user_email_only"
    ])
  })

  test("4. runs manual full 2FA reset transaction for a single user without affecting sessions or other users", async () => {
    const runner = await createRunner(dialect)

    await insertUser(runner, {
      id: "target_user",
      emailAddress: "target@example.com",
      twoFactorEnabled: 1,
      updatedAt: 1000
    })

    await insertUser(runner, {
      id: "other_user",
      emailAddress: "other@example.com",
      twoFactorEnabled: 1,
      updatedAt: 1000
    })

    await insertSession(runner, "sess_target", "target_user")
    await insertSession(runner, "sess_other", "other_user")

    await insertTwoFactor(runner, {
      id: "tf_target_totp",
      userId: "target_user",
      method: "totp",
      key: sampleBytes
    })

    await insertTwoFactor(runner, {
      id: "tf_target_email",
      userId: "target_user",
      method: "email_code"
    })

    await insertTwoFactor(runner, {
      id: "tf_other_totp",
      userId: "other_user",
      method: "totp",
      key: sampleBytes
    })

    await insertRecoveryCode(runner, "rc_target_1", "target_user", 1)
    await insertRecoveryCode(runner, "rc_target_2", "target_user", 2)
    await insertRecoveryCode(runner, "rc_other_1", "other_user", 3)

    await insertVerification(runner, {
      id: "ver_target_remembered",
      action: "remembered_device",
      userId: "target_user"
    })

    await insertVerification(runner, {
      id: "ver_target_pending",
      action: "password_update",
      userId: "target_user",
      sessionId: "sess_target"
    })

    await insertVerification(runner, {
      id: "ver_other_remembered",
      action: "remembered_device",
      userId: "other_user"
    })

    await insertVerification(runner, {
      id: "ver_anon_signup",
      action: "signup",
      userId: null
    })

    const resetSQL = adaptForDialect(
      manualResetSQL.replaceAll("'the user ID'", "'target_user'"),
      dialect
    )

    const before = Date.now() - 1
    await runner.exec(`BEGIN;\n${resetSQL}\nCOMMIT;`)
    const after = Date.now() + 1

    const [targetUser] = await runner.query(
      "SELECT two_factor_enabled, updated_at FROM \"user\" WHERE id = 'target_user'"
    )

    expect(Boolean(targetUser!.two_factor_enabled)).toBe(false)
    expect(Number(targetUser!.updated_at)).toBeGreaterThanOrEqual(before)
    expect(Number(targetUser!.updated_at)).toBeLessThanOrEqual(after)

    const [otherUser] = await runner.query(
      "SELECT two_factor_enabled, updated_at FROM \"user\" WHERE id = 'other_user'"
    )

    expect(Boolean(otherUser!.two_factor_enabled)).toBe(true)
    expect(Number(otherUser!.updated_at)).toBe(1000)

    expect(
      (await runner.query('SELECT id FROM "two_factor" ORDER BY id')).map((row) => row.id)
    ).toEqual(["tf_other_totp"])

    expect(
      (await runner.query('SELECT id FROM "recovery_code" ORDER BY id')).map((row) => row.id)
    ).toEqual(["rc_other_1"])

    expect(
      (await runner.query('SELECT id FROM "verification" ORDER BY id')).map((row) => row.id)
    ).toEqual(["ver_anon_signup", "ver_other_remembered"])

    // Both users remain signed in.
    expect(
      (await runner.query('SELECT id FROM "session" ORDER BY id')).map((row) => row.id)
    ).toEqual(["sess_other", "sess_target"])
  })

  test("5. deletes only remembered_device rows from verification", async () => {
    const runner = await createRunner(dialect)

    await insertUser(runner, { id: "user_1", emailAddress: "a@example.com", twoFactorEnabled: 1 })
    await insertUser(runner, { id: "user_2", emailAddress: "b@example.com", twoFactorEnabled: 1 })
    await insertSession(runner, "sess_1", "user_1")

    await insertVerification(runner, {
      id: "ver_rd_1",
      action: "remembered_device",
      userId: "user_1"
    })

    await insertVerification(runner, {
      id: "ver_rd_2",
      action: "remembered_device",
      userId: "user_2"
    })

    await insertVerification(runner, {
      id: "ver_signup",
      action: "signup",
      userId: null
    })

    await insertVerification(runner, {
      id: "ver_2fa",
      action: "two_factor_verification",
      userId: "user_1"
    })

    await insertVerification(runner, {
      id: "ver_pw",
      action: "password_update",
      userId: "user_1",
      sessionId: "sess_1"
    })

    await runner.exec(deleteRememberedDevicesSQL)

    const remaining = await runner.query('SELECT id, action FROM "verification" ORDER BY id')

    expect(remaining).toEqual([
      { id: "ver_2fa", action: "two_factor_verification" },
      { id: "ver_pw", action: "password_update" },
      { id: "ver_signup", action: "signup" }
    ])

    expect(await runner.query('SELECT id FROM "session"')).toEqual([{ id: "sess_1" }])
  })

  test("7. counts passkeys by algorithm, and finds who would lose their only ones", async () => {
    const runner = await createRunner(dialect)

    // The start of an Ed25519 key, which auth.ts can't create.
    const createEd25519Key = (byte: number) =>
      Buffer.concat([Buffer.from("a4010103272006215820", "hex"), Buffer.alloc(32, byte)])

    const keys = passkeyAlgorithms.map(
      (algorithm) => [algorithm, createPasskey({ algorithm }).key.cosePublicKey] as const
    )

    await insertUser(runner, { id: "only_es256", passkeyOnly: 1 })
    await insertUser(runner, { id: "every_key", passkeyOnly: 1 })
    await insertUser(runner, { id: "not_passkey_only" })
    await insertUser(runner, { id: "only_ed25519" })

    for (const [index, [userId, key]] of [
      ...[...keys.map(([, key]) => key), createEd25519Key(1)].map(
        (key) => ["every_key", key] as const
      ),
      ["only_es256", createPasskey().key.cosePublicKey] as const,
      ["not_passkey_only", createPasskey().key.cosePublicKey] as const,
      ["only_ed25519", createEd25519Key(2)] as const
    ].entries()) {
      await runner.query(
        "INSERT INTO passkey (id, user_id, name, webauthn_credential_id, webauthn_authenticator_id, cose_public_key, backup_eligible, sign_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          String(index),
          userId,
          "Laptop",
          new Uint8Array([index]),
          new Uint8Array(16),
          new Uint8Array(key),
          0,
          0,
          toDate(runner, 1000)
        ]
      )
    }

    const counts = await runner.query(adaptForDialect(countPasskeysQuery!, dialect))

    expect(
      Object.fromEntries(
        counts.map((row) => [row.algorithm, [row.passkeys, row.users].map(Number)])
      )
    ).toEqual({
      ...Object.fromEntries(keys.map(([algorithm]) => [algorithm, [1, 1]])),
      ES256: [3, 3],
      Ed25519: [2, 2]
    })

    expect(await runner.query(adaptForDialect(findPasskeyOnlyQuery!, dialect))).toEqual([
      { id: "only_es256" }
    ])

    expect(await runner.query(adaptForDialect(findEd25519Query!, dialect))).toEqual([
      { user_id: "only_ed25519" }
    ])
  })

  test("8. counts authenticator apps by the size of their key", async () => {
    const runner = await createRunner(dialect)
    const server = { totp: { issuer: "Example", encryptionKey: "a" } } as SharedServer

    for (const [userId, algorithm] of [
      ["a", "SHA1"],
      ["b", "SHA256"],
      ["c", "SHA256"]
    ] as const) {
      await insertUser(runner, { id: userId })
      const key = await encryptTOTPCredential(server, userId, generateTOTPCredential(algorithm))
      await insertTwoFactor(runner, { id: userId, userId, method: "totp", key })
    }

    await insertTwoFactor(runner, { id: "email", userId: "a", method: "email_code" })
    const rows = await runner.query(countAuthenticatorAppsQuery)

    expect(Object.fromEntries(rows.map((row) => [row.size, Number(row.apps)]))).toEqual({
      49: 1,
      61: 2
    })
  })
})
