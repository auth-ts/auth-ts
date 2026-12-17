import { readFileSync } from "node:fs"
import { join } from "node:path"
import { PGlite } from "@electric-sql/pglite"
import {
  generateDrizzleJson,
  generateMigration
} from "drizzle-kit/api-postgres"
import { beforeAll, describe, expect, it } from "vitest"
import * as schema from "../src/db/schema"

const client = new PGlite()

/** RLS with no policy denies everything. */
const SERVER_ONLY = ["verifications", "rateLimits"]

/** Denial needs a row to deny. */
const seedRow: Record<string, string> = {
  rateLimits: `insert into "rateLimits" ("key", "tokenCount", "lastRefilledAt")
               values ('k', 4, now())`,
  verifications: `insert into "verifications"
                    ("verifyingAction", "emailAddress", "emailCodeHash", "emailCodeSalt")
                  values ('signup', 'a@example.test', 'x', 'y')`
}

/** No column here is a secret. */
const READABLE = ["sessions"]

/** Every users column but the password. */
const USER_COLUMNS = [
  "id",
  "emailAddress",
  "phoneNumber",
  "name",
  "image",
  "type",
  "primaryUserId",
  "createdAt",
  "updatedAt"
]

const PASSWORD_COLUMNS = ["passwordHash", "passwordSalt"]

/** Every identities column but the tokens. */
const IDENTITY_COLUMNS = [
  "id",
  "userId",
  "provider",
  "providerUserId",
  "label",
  "scope",
  "createdAt",
  "updatedAt"
]

const TOKEN_COLUMNS = [
  "accessToken",
  "accessTokenExpiresAt",
  "refreshToken",
  "refreshTokenExpiresAt"
]

/** Every passkeys column but the public key. */
const PASSKEY_COLUMNS = [
  "id",
  "userId",
  "webauthnCredentialId",
  "webauthnAuthenticatorId",
  "name",
  "createdAt"
]

/** Exact: new columns are granted by default. */
const WRITABLE: Record<string, string[]> = {
  users: ["name", "image", "updatedAt"]
}

beforeAll(async () => {
  await client.exec(`
    create role authenticated login;
    create schema auth;
    create function auth.user_id() returns text as $$
      select nullif(current_setting('test.userId', true), '')
    $$ language sql;
    create function auth.uid() returns uuid as $$
      select cast(auth.user_id() as uuid)
    $$ language sql;
  `)
  for (const statement of await generateMigration(
    await generateDrizzleJson({}),
    await generateDrizzleJson(schema as Record<string, unknown>)
  )) {
    await client.exec(statement)
  }
  const sql = (name: string) =>
    readFileSync(join(import.meta.dirname, "../src/db", name), "utf8")
  await client.exec(sql("privileges.sql"))
  await client.exec(sql("triggers.sql"))

  // A grant is unreachable without a policy
  for (const table of [...READABLE, "users", "identities", "passkeys"]) {
    await client.exec(
      `create policy "read" on "${table}" for select to authenticated using (true)`
    )
  }
})

describe("privileges.sql", () => {
  it.each(READABLE)("lets the Data API role read %s whole", async (table) => {
    await client.exec("set role authenticated")
    try {
      await expect(
        client.exec(`select * from "${table}"`)
      ).resolves.toBeDefined()
    } finally {
      await client.exec("reset role")
    }
  })

  it.each([
    ["users", USER_COLUMNS, PASSWORD_COLUMNS],
    ["identities", IDENTITY_COLUMNS, TOKEN_COLUMNS],
    ["passkeys", PASSKEY_COLUMNS, ["cosePublicKey"]]
  ])(
    "lets %s be read in exactly the columns it grants",
    async (table, readable, withheld) => {
      const granted = await client.query<{ column_name: string }>(
        `select column_name from information_schema.column_privileges
         where grantee = 'authenticated' and privilege_type = 'SELECT'
           and table_name = $1`,
        [table]
      )
      const columns = await client.query<{ column_name: string }>(
        `select column_name from information_schema.columns
         where table_name = $1`,
        [table]
      )

      expect(granted.rows.map((row) => row.column_name).sort()).toEqual(
        [...readable].sort()
      )
      expect(columns.rows.map((row) => row.column_name).sort()).toEqual(
        [...readable, ...withheld].sort()
      )
    }
  )

  it("keeps password hashes from the Data API role", async () => {
    await client.exec(`
      insert into "users" ("emailAddress", "passwordHash", "passwordSalt")
      values ('password@example.test', '12$secret-hash', 'secret-salt')`)

    await client.exec("set role authenticated")
    try {
      const visible = await client.query(
        `select ${USER_COLUMNS.map((column) => `"${column}"`).join(", ")}
           from "users" where "emailAddress" = 'password@example.test'`
      )
      expect(visible.rows).toHaveLength(1)
      expect(JSON.stringify(visible.rows)).not.toContain("secret-")

      await expect(client.exec(`select * from "users"`)).rejects.toThrow(
        /permission denied/
      )
      for (const column of PASSWORD_COLUMNS) {
        await expect(
          client.exec(`select "${column}" from "users"`),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(`select "id" from "users" where "${column}" is not null`),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(`select "id" from "users" order by "${column}"`),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(`update "users" set "name" = 'x' returning "${column}"`),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(`update "users" set "${column}" = 'x'`),
          column
        ).rejects.toThrow(/permission denied/)
      }
    } finally {
      await client.exec("reset role")
    }
  })

  it("keeps passkey public keys from the Data API role", async () => {
    await client.exec(`
      insert into "users" ("id") values (uuidv7());
      insert into "passkeys"
        ("userId", "webauthnCredentialId", "webauthnAuthenticatorId", "cosePublicKey", "name")
      select "id", 'credential', 'authenticator', 'public-key', 'Laptop'
        from "users" limit 1`)

    await client.exec("set role authenticated")
    try {
      const visible = await client.query(
        `select ${PASSKEY_COLUMNS.map((column) => `"${column}"`).join(", ")}
           from "passkeys"`
      )
      expect(visible.rows).toHaveLength(1)

      await expect(client.exec(`select * from "passkeys"`)).rejects.toThrow(
        /permission denied/
      )
      await expect(
        client.exec(`select "cosePublicKey" from "passkeys"`)
      ).rejects.toThrow(/permission denied/)
    } finally {
      await client.exec("reset role")
    }
  })

  it("keeps provider tokens from the Data API role", async () => {
    await client.exec(`
      insert into "users" ("id") values (uuidv7());
      insert into "identities"
        ("userId", "provider", "providerUserId", "accessToken", "refreshToken")
      select "id", 'github', 'p1', 'encrypted-access', 'encrypted-refresh'
        from "users" limit 1`)

    await client.exec("set role authenticated")
    try {
      const visible = await client.query(
        `select ${IDENTITY_COLUMNS.map((column) => `"${column}"`).join(", ")}
           from "identities"`
      )
      expect(visible.rows).toHaveLength(1)
      expect(JSON.stringify(visible.rows)).not.toContain("encrypted-")

      await expect(client.exec(`select * from "identities"`)).rejects.toThrow(
        /permission denied/
      )
      for (const column of TOKEN_COLUMNS) {
        await expect(
          client.exec(`select "${column}" from "identities"`),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(
            `select "id" from "identities" where "${column}" is not null`
          ),
          column
        ).rejects.toThrow(/permission denied/)
        await expect(
          client.exec(`delete from "identities" returning "${column}"`),
          column
        ).rejects.toThrow(/permission denied/)
      }
    } finally {
      await client.exec("reset role")
    }
  })

  it.each(Object.keys(WRITABLE))(
    "lets %s be updated in exactly the columns it grants",
    async (table) => {
      const columns = async (query: string, parameters: unknown[]) =>
        (await client.query<{ column_name: string }>(query, parameters)).rows
          .map((row) => row.column_name)
          .sort()

      const granted = await columns(
        `select column_name from information_schema.column_privileges
         where grantee = 'authenticated' and privilege_type = 'UPDATE'
           and table_name = $1`,
        [table]
      )

      expect(granted).toEqual([...(WRITABLE[table] ?? [])].sort())
    }
  )

  it("refuses the self-promotion the users grant exists to stop", async () => {
    await client.exec("set role authenticated")
    try {
      await expect(
        client.exec(`update "users" set "type" = 'admin'`)
      ).rejects.toThrow()
      await expect(
        client.exec(`update "users" set "emailAddress" = 'someone@example.com'`)
      ).rejects.toThrow()
    } finally {
      await client.exec("reset role")
    }
  })

  it("enables row level security on every table", async () => {
    // Default privileges grant CRUD to new tables
    const unprotected = await client.query<{ relname: string }>(
      `select relname from pg_class
        where relnamespace = 'public'::regnamespace
          and relkind = 'r' and not relrowsecurity`
    )

    expect(unprotected.rows.map((row) => row.relname)).toEqual([])
  })

  it.each(SERVER_ONLY)(
    "denies every row and write of %s under policy-less RLS",
    async (table) => {
      await client.exec(seedRow[table] ?? "")

      await client.exec("set role authenticated")
      try {
        const visible = await client.query(
          `select count(*) as n from "${table}"`
        )
        expect(visible.rows).toEqual([{ n: 0 }])
        await expect(
          client.exec(`delete from "${table}"`)
        ).resolves.toMatchObject([{ affectedRows: 0 }])
      } finally {
        await client.exec("reset role")
      }
    }
  )
})

describe("triggers.sql", () => {
  // todos.updatedAt is the client's to set.
  it("stamps users.updatedAt from the database, whoever wrote the row", async () => {
    const { id } = (
      await client.query<{ id: string }>(
        `insert into "users" ("type") values ('user') returning "id"`
      )
    ).rows[0] as { id: string }

    await client.exec(
      `update "users" set "updatedAt" = '2000-01-01' where "id" = '${id}'`
    )
    const [row] = (
      await client.query<{ updatedAt: Date }>(
        `select "updatedAt" from "users" where "id" = '${id}'`
      )
    ).rows

    expect(row?.updatedAt.getFullYear()).toBeGreaterThan(2000)
  })
})
