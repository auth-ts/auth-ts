import { describe, expect, test, vi } from "vitest"
import { createAuthClient } from "../src/client"
import { type AuthOptions, createAuth, createAuthDatabase } from "../src/index"
import { createSharedServer } from "../src/server"
import { createTestApp } from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import { createProviderServer } from "./helpers/provider"

// Most decisions are checked twice: typecheck fails if @ts-expect-error has no error, and the test fails if
// createAuth disagrees.
const database = new DocumentDatabase()
const send = vi.fn(async () => {})
const emailAddress = { sendCode: send }
const phoneNumber = { sendCode: send }
const key = "a".repeat(32)
const totp = { issuer: "Example", encryptionKey: key }
const acme = createProviderServer().config
const base = { database, emailAddress, password: true } as const
const text: any = "false"

const createUntyped = (options: object) => createAuth({ ...base, ...options } as AuthOptions)

describe("URLs", () => {
  test.each([
    "localhost:3000",
    "javascript:alert(1)",
    "file:///a",
    1,
    // new URL takes another host than the one that is written here, or ignores a part.
    "https:///token",
    "https:/evil.com/token",
    "https://example.com\\@evil.com",
    "https://example.com/callback\n",
    "https://user:secret@example.com/token"
  ])("%j is refused", (url) => {
    const options: [string, object][] = [
      ["origin", { origin: url }],
      ["trustedOrigins[1]", { trustedOrigins: ["https://a.com", url] }],
      ...["authorizationURL", "tokenURL", "callbackURL"].map((name): [string, object] => [
        `oauth.acme.${name}`,
        { oauth: { acme: { ...acme, [name]: url } } }
      ])
    ]

    for (const [name, option] of options) {
      // The whole message, because the URL can have a password.
      expect(() => createUntyped(option)).toThrow(
        new Error(`${name} must be a URL, such as https://example.com`)
      )
    }
  })

  test("only an origin can be an app", () => {
    const trustedOrigins = ["https://example.com/", "http://localhost:3000", "capacitor://app"]
    const { trustedOrigins: resolved } = createSharedServer({ ...base, trustedOrigins })
    expect(resolved).toEqual(["https://example.com", "http://localhost:3000", "capacitor://app"])

    expect(() =>
      createAuth({ ...base, oauth: { acme: { ...acme, tokenURL: "capacitor://app" } } })
    ).toThrow("oauth.acme.tokenURL must be a URL")
  })

  // Its host is in the public address of the keys, and all of it is in every JWT.
  test("an issuer has a clear host, or is a name", () => {
    for (const issuer of [
      ["https://a.com"],
      "https:///a.com/auth",
      "https://user:secret@a.com",
      "blob:https://user:secret@a.com/b",
      "urn://user:secret@a.com",
      "did://["
    ]) {
      expect(() => createUntyped({ jwt: { key, issuer } })).toThrow(
        new Error("jwt.issuer must be a URL, such as https://example.com")
      )
    }

    for (const issuer of ["https://a.com/api/auth", "urn:example:auth"]) {
      createAuth({ ...base, jwt: { key, issuer } })
    }
  })

  test("basePath has to be a path that a request can match", () => {
    // The browser would send //action to another host.
    for (const basePath of ["/", "//a.com", "/\\a.com", "api/auth", "/auth?a=b", "/a b", 123]) {
      const options = { basePath } as { basePath: string }
      const message = "basePath must be a path such as /api/auth, or empty for the root"
      expect(() => createAuth({ ...base, ...options })).toThrow(message)
      expect(() => createAuthClient(options)).toThrow(message)
    }

    for (const basePath of ["/auth", ""]) {
      expect(createSharedServer({ ...base, basePath }).basePath).toBe(basePath)
      createAuthClient({ basePath })
    }
  })
})

describe("OAuth providers", () => {
  test("need getUser, also while they are off", () => {
    const { getUser: _, ...withoutGetUser } = acme
    const message = "oauth.acme.getUser must be a function"
    // @ts-expect-error getUser is missing
    expect(() => createAuth({ database, oauth: { acme: withoutGetUser } })).toThrow(message)

    expect(() =>
      // @ts-expect-error getUser is missing
      createAuth({ ...base, oauth: { acme: { ...withoutGetUser, enabled: false } } })
    ).toThrow(message)

    createAuth({ database, oauth: { acme } })
    createAuth({ ...base, oauth: { acme: { ...acme, enabled: false } } })
  })

  test("need their other settings", () => {
    const { clientId: _, ...withoutClientId } = acme

    // @ts-expect-error clientId is missing
    expect(() => createAuth({ database, oauth: { acme: withoutClientId } })).toThrow(
      "oauth.acme.clientId must be a string"
    )

    // @ts-expect-error scopes is a list
    expect(() => createAuth({ database, oauth: { acme: { ...acme, scopes: "email" } } })).toThrow(
      "oauth.acme.scopes must be a list of strings"
    )

    const tokenEndpointAuthMethod = "client_secret_jwt"

    expect(() =>
      // @ts-expect-error there are two ways
      createAuth({ database, oauth: { acme: { ...acme, tokenEndpointAuthMethod } } })
    ).toThrow("oauth.acme.tokenEndpointAuthMethod must be client_secret_post or")

    // @ts-expect-error they need a name
    expect(() => createAuth({ ...base, oauth: [acme] })).toThrow("oauth must be an object")

    // @ts-expect-error leave out the name instead
    expect(() => createAuth({ ...base, oauth: { acme: undefined } })).toThrow(
      "oauth.acme must be a provider"
    )
  })

  test("have authorizationParams with any names, but only strings", () => {
    const path = "oauth.acme.authorizationParams"

    expect(() =>
      // @ts-expect-error a string
      createAuth({ database, oauth: { acme: { ...acme, authorizationParams: "prompt=login" } } })
    ).toThrow(`${path} must be an object`)

    expect(() =>
      // @ts-expect-error a number
      createAuth({ database, oauth: { acme: { ...acme, authorizationParams: { max_age: 60 } } } })
    ).toThrow(`${path}.max_age must be a string`)

    createAuth({ database, oauth: { acme: { ...acme, authorizationParams: { "a.b": "" } } } })
  })

  // A build may not have the environment variable. The provider must never get "undefined".
  test.each<[string, object]>([
    ["clientId", { clientId: undefined }],
    ["clientSecret", { clientSecret: undefined }],
    ["tokenURL", { tokenURL: undefined }],
    ["tokenEncryptionKey", { tokenEncryptionKey: undefined }],
    ["authorizationParams.audience", { authorizationParams: { audience: undefined } }]
  ])("can wait for %s until someone signs in", async (name, missing) => {
    const oauth = { acme: { ...acme, ...missing } }
    const app = await createTestApp({ methods: ["oauth"], oauth })

    expect(await app.openBrowser().run("start_oauth_signin", { provider: "acme" })).toBe(
      "unexpected_error"
    )

    expect(app.logs).toMatchObject([{ message: `Error: oauth.acme.${name} is not set` }])
    expect(await app.database.query("SELECT id FROM verification")).toEqual([])
  })
})

test("an authenticator app needs an issuer and a key", () => {
  const message = "password.twoFactor.totp needs an issuer and an encryptionKey"

  expect(() =>
    // @ts-expect-error issuer is missing
    createAuth({ ...base, password: { twoFactor: { totp: { encryptionKey: key } } } })
  ).toThrow(message)

  expect(() =>
    // @ts-expect-error encryptionKey is missing
    createAuth({ ...base, password: { twoFactor: { totp: { issuer: "Example" } } } })
  ).toThrow(message)

  createAuth({ ...base, password: { twoFactor: { totp } } })
})

test("a JWT needs a key unless it's off", () => {
  // @ts-expect-error key is missing
  expect(() => createAuth({ ...base, jwt: {} })).toThrow("jwt needs a key")

  // @ts-expect-error a number
  expect(() => createAuth({ ...base, jwt: { enabled: false, key: 1 } })).toThrow(
    "jwt.key must be a string or a list of strings"
  )

  createAuth({ ...base, jwt: { key: process.env.AUTH_TS_MISSING! } })
  createAuth({ ...base, jwt: { enabled: false } })
})

test("a contact needs sendCode", () => {
  // @ts-expect-error sendCode is missing
  expect(() => createAuth({ database, emailAddress: {}, password: true })).toThrow(
    "emailAddress needs a sendCode function"
  )

  createAuth({ database, phoneNumber, password: {} })
})

test("notices of password and passkey need emailAddress", () => {
  expect(() =>
    // @ts-expect-error there's nowhere to send it
    createAuth({ database, phoneNumber, password: { sendPasswordUpdatedEmail: send } })
  ).toThrow("password.sendPasswordUpdatedEmail needs emailAddress")

  // TypeScript allows them in a variable.
  const passkey = { enabled: false, sendPasskeyDeletedNotificationEmail: send }

  expect(() => createAuth({ database, oauth: { acme }, passkey })).toThrow(
    "passkey.sendPasskeyDeletedNotificationEmail needs emailAddress"
  )

  // The ones of twoFactor can go to an address from a provider.
  const twoFactor = { totp, sendTwoFactorRegisteredNotificationEmail: send }
  createAuth({ database, phoneNumber, password: { twoFactor }, oauth: { acme } })
})

test("the database needs the functions that run queries, and they aren't called", () => {
  const call = vi.fn()
  // @ts-expect-error database is missing
  expect(() => createAuth({ emailAddress, password: true })).toThrow("database must be { db }")

  // @ts-expect-error it's a D1 binding, without drizzle()
  expect(() => createAuth({ ...base, database: { db: { prepare: call, batch: call } } })).toThrow(
    "database.db must be your Drizzle connection, but it has no all function"
  )

  // @ts-expect-error the other functions are missing
  expect(() => createAuth({ ...base, database: { findOne: call } })).toThrow(
    "database must be a database adapter, but it has no findMany function"
  )

  const db = { all: call, run: call, transaction: call, batch: call }
  createAuth({ ...base, database: { db } })
  createUntyped({ database: { db: { execute: call, transaction: call } } })
  expect(call).not.toHaveBeenCalled()
})

test("createAuthDatabase checks its options", () => {
  const driver = { query: async () => [], transaction: async () => [] }

  // @ts-expect-error query is missing
  expect(() => createAuthDatabase({ transaction: driver.transaction })).toThrow(
    "createAuthDatabase needs a query function"
  )

  // It would run as SQLite without an error.
  // @ts-expect-error it's dialect
  expect(() => createAuthDatabase({ ...driver, dialetc: "postgresql" })).toThrow(
    'Unknown option "createAuthDatabase.dialetc"'
  )

  // It would run as SQLite.
  // @ts-expect-error it's postgresql
  expect(() => createAuthDatabase({ ...driver, dialect: "postgres" })).toThrow(
    "dialect in createAuthDatabase must be sqlite or postgresql"
  )

  expect(() => createAuthDatabase({ ...driver, camelCase: text })).toThrow(
    "camelCase in createAuthDatabase must be true or false"
  )
})

// Such as from an environment variable. "false" would count as on.
test.each<[string, object]>([
  ["passkey.allowPasskeyOnly", { passkey: { allowPasskeyOnly: text } }],
  ["session.accountSwitching", { session: { accountSwitching: text } }],
  ["oauth.acme.enabled", { oauth: { acme: { ...acme, enabled: text } } }],
  ["oauth.acme.automaticLinking", { oauth: { acme: { ...acme, automaticLinking: text } } }],
  [
    "password.twoFactor.allowRememberDevice",
    { password: { twoFactor: { totp, allowRememberDevice: text } } }
  ],
  ["allowSignup", { allowSignup: text }]
])("%s has to be true or false", (name, options) => {
  expect(() => createUntyped(options)).toThrow(`${name} must be true`)
})

test("functions have to be functions, and aren't called", () => {
  for (const [name, options] of [
    ["setCookie", { setCookie: true }],
    ["password.validate", { password: { validate: true } }],
    [
      "emailAddress.sendSignedInNotificationEmail",
      { emailAddress: { sendCode: send, sendSignedInNotificationEmail: true } }
    ]
  ] as const) {
    expect(() => createUntyped(options)).toThrow(`${name} must be a function`)
  }

  const call = vi.fn()

  createAuth({
    database,
    emailAddress: { sendCode: call },
    password: { validate: call },
    oauth: { acme: { ...acme, getUser: call } },
    allowSignup: call,
    rateLimit: call,
    setCookie: call
  })

  expect(call).not.toHaveBeenCalled()
})

test("names other settings that can't work", () => {
  // @ts-expect-error there's no such limit
  expect(() => createAuth({ ...base, rateLimit: "redis" })).toThrow("rateLimit must be true, false")
  // @ts-expect-error it isn't one switch
  expect(() => createAuth({ ...base, logs: true })).toThrow("logs must be an object")

  // @ts-expect-error a string
  expect(() => createAuth({ ...base, applicationActions: "export_data" })).toThrow(
    "applicationActions must be a list of names"
  )

  // It would throw on every request.
  expect(() => createAuth({ ...base, clientIPAddressHeader: "X-Real-IP: " })).toThrow(
    "clientIPAddressHeader must be the name of a header, such as X-Real-IP"
  )
})

test("a log that is undefined keeps its default", () => {
  const options = { ...base, logs: { internalError: undefined } } as AuthOptions
  expect(createSharedServer(options).logging.internalError).toBe(true)
})

test("null counts as left out for whole options", () => {
  const names = "phoneNumber username passkey signinCode oauth jwt session cookies logs setCookie"
  const options = Object.fromEntries(names.split(" ").map((name) => [name, null]))
  const { authMethods, session, logging } = createSharedServer(base)

  expect(createSharedServer({ ...base, ...options } as AuthOptions)).toMatchObject({
    authMethods,
    session,
    logging,
    jwt: null
  })
})

describe("unknown options", () => {
  // Ignoring one would leave its option on, for example. The names are only compared exactly.
  const getOptions = (settings: object): [string, object][] => [
    ["signinCode", { signinCode: settings }],
    ["username", { username: settings }],
    ["passkey", { passkey: settings }],
    ["password", { password: settings }],
    ["password.reset", { password: { reset: settings } }],
    ["password.twoFactor", { password: { twoFactor: settings } }],
    ["password.twoFactor.totp", { password: { twoFactor: { totp: settings } } }],
    [
      "password.twoFactor.identityVerification",
      { password: { twoFactor: { totp, identityVerification: settings } } }
    ],
    ["emailAddress", { emailAddress: settings }],
    ["phoneNumber", { phoneNumber: settings }],
    ["session", { session: settings }],
    ["jwt", { jwt: settings }],
    ["cookies", { cookies: settings }],
    ["logs", { logs: settings }],
    ["database", { database: settings }],
    ["oauth.acme", { oauth: { acme: settings } }]
  ]

  test.each(getOptions({ banana: 1 }))("are refused in %s", (name, options) => {
    expect(() => createUntyped(options)).toThrow(`Unknown option "${name}.banana". ${name} takes `)
  })

  // A class could inherit one, or have it in a getter.
  test.each(getOptions(new (class Settings {})()))("%s has to be plain", (name, options) => {
    expect(() => createUntyped(options)).toThrow(`${name} must be a plain object, not a class`)
  })

  test("are refused in a literal by TypeScript, and in a variable when the app starts", () => {
    const twoFactor = { emailAddress: true }
    // @ts-expect-error it's in password
    expect(() => createAuth({ ...base, twoFactor })).toThrow('Unknown option "twoFactor"')
    const password = { enabled: true, resett: false }

    expect(() => createAuth({ database, emailAddress, password })).toThrow(
      'Unknown option "password.resett"'
    )
  })

  test("don't include what belongs to the app", () => {
    // These have fields of the app's own, and refer back to themselves.
    const client: Record<string, unknown> = { banana: 1 }
    client.client = client
    const call = Object.assign(vi.fn(), client)
    const db = { all: call, run: call, transaction: call, batch: call, ...client }
    createAuth({ ...base, database: Object.assign(new DocumentDatabase(), client) })
    createAuth({ database: { db }, emailAddress: { sendCode: call }, password: true })
    expect(call).not.toHaveBeenCalled()
  })
})
