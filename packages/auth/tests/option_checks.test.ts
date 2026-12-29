import { describe, expect, expectTypeOf, type Mock, test, vi } from "vitest"
import {
  type AuthOptions,
  createAuth,
  createAuthDatabase,
  type DrizzleDatabaseOptions
} from "../src/index"
import { createAuthClient } from "../src/client"
import { getProviderUser } from "../src/oauth"
import { getOAuthEncryptionKeys } from "../src/oauth_token_encryption"
import { createSharedServer } from "../src/server"
import { createTestApp } from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import { createProviderServer } from "./helpers/provider"

// Each decision is checked twice: typecheck fails if @ts-expect-error has no error, and the test fails if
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

// new URL accepts these, but takes another host than the one that is written, or ignores a part.
const misleadingURLs = [
  "https:///token",
  "https:/evil.com/token",
  "https:evil.com/token",
  "https:////evil.com/token",
  "https:\\\\evil.com/token",
  "https://\\evil.com",
  "https://example.com\\@evil.com",
  "https://example.com/callback\n",
  "https://exam\tple.com",
  " https://example.com",
  "\0https://example.com",
  "https://user:secret@example.com/token",
  "https://:secret@example.com/token",
  "https://user@example.com",
  "https://example.com@evil.com",
  "https://@example.com/token"
]

test.each(misleadingURLs)("%j is a URL to new URL, but not to an option", (url) => {
  expect(URL.canParse(url)).toBe(true)
  const providers = ["authorizationURL", "tokenURL", "callbackURL"]

  const options: [string, object][] = [
    ["origin", { origin: url }],
    ["trustedOrigins[0]", { trustedOrigins: [url] }],
    ...providers.map((name): [string, object] => [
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

describe("OAuth providers", () => {
  const { getUser, ...withoutGetUser } = acme
  const { clientId, ...withoutClientId } = acme
  const { scopes, ...withoutScopes } = acme

  test("need getUser, also while they are off", () => {
    const message = "oauth.acme.getUser must be a function"
    // @ts-expect-error getUser is missing
    expect(() => createAuth({ database, oauth: { acme: withoutGetUser } })).toThrow(message)

    expect(() =>
      // @ts-expect-error getUser is missing
      createAuth({ ...base, oauth: { acme: { ...withoutGetUser, enabled: false } } })
    ).toThrow(message)

    // @ts-expect-error it isn't a function
    expect(() => createAuth({ database, oauth: { acme: { ...acme, getUser: true } } })).toThrow(
      message
    )

    expect(() =>
      createUntyped({ oauth: { acme, other: { ...acme, getUser: undefined } } })
    ).toThrow("oauth.other.getUser must be a function")

    createAuth({ database, oauth: { acme } })
    createAuth({ ...base, oauth: { acme: { ...acme, enabled: false } } })
    createAuth({ ...base, oauth: { acme: { ...withoutGetUser, getUser } } })
  })

  test("need their other settings", () => {
    // @ts-expect-error clientId is missing
    expect(() => createAuth({ database, oauth: { acme: withoutClientId } })).toThrow(
      "oauth.acme.clientId must be a string"
    )

    // @ts-expect-error scopes is missing
    expect(() => createAuth({ database, oauth: { acme: withoutScopes } })).toThrow(
      "oauth.acme.scopes must be a list of strings"
    )

    // @ts-expect-error scopes is a list
    expect(() => createAuth({ database, oauth: { acme: { ...acme, scopes: "email" } } })).toThrow(
      "oauth.acme.scopes must be a list of strings"
    )

    expect(() =>
      createAuth({
        database,
        // @ts-expect-error there are two ways
        oauth: { acme: { ...acme, tokenEndpointAuthMethod: "client_secret_jwt" } }
      })
    ).toThrow(
      "oauth.acme.tokenEndpointAuthMethod must be client_secret_post or client_secret_basic"
    )

    createAuth({ database, oauth: { acme: { ...withoutClientId, clientId } } })
    createAuth({ database, oauth: { acme: { ...withoutScopes, scopes } } })

    createAuth({
      database,
      oauth: { acme: { ...acme, tokenEndpointAuthMethod: "client_secret_basic" } }
    })
  })

  test("are in an object", () => {
    // @ts-expect-error they need a name
    expect(() => createAuth({ ...base, oauth: [acme] })).toThrow("oauth must be an object")

    // Such as a condition in JavaScript. TypeScript refuses undefined in a literal too.
    expect(() =>
      // @ts-expect-error leave out the name instead
      createAuth({ ...base, oauth: { acme: undefined } })
    ).toThrow("oauth.acme must be a provider")

    // Its providers would be ignored.
    expect(() => createUntyped({ oauth: new Map([["acme", acme]]) })).toThrow(
      "oauth must be an object"
    )

    createAuth({ ...base, oauth: undefined })
    createAuth({ ...base, oauth: {} })
  })

  test("need URLs of a website", () => {
    for (const setting of ["authorizationURL", "tokenURL", "callbackURL"]) {
      const urls = ["", "/token", "acme.test/token", "localhost:3000", "myapp://acme.test", 1]

      for (const url of urls) {
        expect(() => createUntyped({ oauth: { acme: { ...acme, [setting]: url } } })).toThrow(
          `oauth.acme.${setting} must be a URL, such as https://example.com`
        )
      }

      for (const url of ["http://localhost:3000/a", "HTTPS://[::1]:3000", "https://a.com?b=@c"]) {
        createUntyped({ oauth: { acme: { ...acme, [setting]: url } } })
      }

      createUntyped({ oauth: { acme: { ...acme, [setting]: undefined } } })
    }
  })

  test("can wait for an environment variable until someone signs in", async () => {
    const missing = process.env.AUTH_TS_MISSING!
    expectTypeOf(missing).toEqualTypeOf<string>()

    for (const setting of ["clientId", "clientSecret", "authorizationURL", "tokenURL"] as const) {
      const oauth = { acme: { ...createProviderServer().config, [setting]: missing } }
      const app = await createTestApp({ methods: ["oauth"], oauth })

      expect(await app.openBrowser().run("start_oauth_signin", oauthValues)).toBe(
        "unexpected_error"
      )

      expect(app.logs).toMatchObject([
        { type: "action_internal_error", message: `Error: oauth.acme.${setting} is not set` }
      ])
    }
  })

  test("say what getUser forgot to return", async () => {
    const getUser: any = async () => {}

    await expect(getProviderUser({ ...acme, getUser }, "a")).rejects.toThrow(
      "getUser must return an id"
    )
  })

  test.each(["", ".", "..", "\ud800"])("can't have the name %j", (name) => {
    expect(() => createAuth({ ...base, oauth: { [name]: acme } })).toThrow(
      `oauth can't have a provider named ${JSON.stringify(name)}`
    )
  })
})

const oauthValues = { provider: "acme", redirectURL: "/", errorURL: "/" }

test("an authenticator app needs an issuer and a key", () => {
  const needsBoth = "password.twoFactor.totp needs an issuer and an encryptionKey"

  expect(() =>
    // @ts-expect-error issuer is missing
    createAuth({ ...base, password: { twoFactor: { totp: { encryptionKey: key } } } })
  ).toThrow(needsBoth)

  expect(() =>
    // @ts-expect-error encryptionKey is missing
    createAuth({ ...base, password: { twoFactor: { totp: { issuer: "Example" } } } })
  ).toThrow(needsBoth)

  // @ts-expect-error it's an object
  expect(() => createAuth({ ...base, password: { twoFactor: { totp: "Example" } } })).toThrow(
    needsBoth
  )

  expect(() =>
    // @ts-expect-error issuer is text
    createAuth({ ...base, password: { twoFactor: { totp: { ...totp, issuer: true } } } })
  ).toThrow("password.twoFactor.totp.issuer must be a string that isn't empty")

  // Such as from slice, which can cut one in half. The link for the app couldn't be made.
  const createWithIssuer = (issuer: string) =>
    createAuth({ ...base, password: { twoFactor: { totp: { ...totp, issuer } } } })

  expect(() => createWithIssuer("Acme 🚀".slice(0, 6))).toThrow(
    "password.twoFactor.totp.issuer has half of a character"
  )

  createWithIssuer("Acme 🚀")

  // An environment variable can be missing during a build.
  const encryptionKey = process.env.AUTH_TS_MISSING!
  createAuth({ ...base, password: { twoFactor: { totp: { issuer: "Example", encryptionKey } } } })
  createAuth({ ...base, password: { twoFactor: { totp } } })
  createAuth({ ...base, password: { twoFactor: { totp: undefined, emailAddress: true } } })
})

test("a JWT needs a key unless it's off", () => {
  // @ts-expect-error key is missing
  expect(() => createAuth({ ...base, jwt: {} })).toThrow("jwt needs a key")
  // @ts-expect-error key is missing
  expect(() => createAuth({ ...base, jwt: { enabled: true } })).toThrow("jwt needs a key")
  // @ts-expect-error it's an object
  expect(() => createAuth({ ...base, jwt: key })).toThrow("jwt needs a key")

  createAuth({ ...base, jwt: { key } })
  createAuth({ ...base, jwt: { key: process.env.AUTH_TS_MISSING! } })
  createAuth({ ...base, jwt: { enabled: false } })
  createAuth({ ...base, jwt: false })
  createAuth({ ...base, jwt: { key, algorithm: "HS256" } })
})

test("a contact needs sendCode", () => {
  const message = "emailAddress needs a sendCode function"
  // @ts-expect-error sendCode is missing
  expect(() => createAuth({ database, emailAddress: {}, password: true })).toThrow(message)

  expect(() =>
    // @ts-expect-error sendCode isn't a function
    createAuth({ database, emailAddress: { sendCode: "a" }, password: true })
  ).toThrow(message)

  // Nothing sends codes here, but adding a method later would.
  expect(() =>
    // @ts-expect-error sendCode is missing
    createAuth({ database, emailAddress: {}, oauth: { acme } })
  ).toThrow(message)

  createAuth({ database, emailAddress, password: {} })
  createAuth({ database, phoneNumber, password: {} })
})

test("notices of password and passkey need emailAddress", () => {
  const getMessage = (name: string) => `${name} needs emailAddress. Without it, nothing is sent`
  const deleted = { sendPasskeyDeletedNotificationEmail: send }
  const updated = { sendPasswordUpdatedEmail: send }
  const deletedMessage = getMessage("passkey.sendPasskeyDeletedNotificationEmail")
  const updatedMessage = getMessage("password.sendPasswordUpdatedEmail")

  expect(() =>
    // @ts-expect-error there's nowhere to send it
    createAuth({
      database,
      phoneNumber,
      signinCode: true,
      passkey: { sendPasskeyDeletedNotificationEmail: send }
    })
  ).toThrow(deletedMessage)

  expect(() =>
    // @ts-expect-error there's nowhere to send it
    createAuth({ database, phoneNumber, password: { sendPasswordUpdatedEmail: send } })
  ).toThrow(updatedMessage)

  // TypeScript allows them in a variable.
  const passkey = { allowPasskeyOnly: true, ...deleted }
  const password = { reset: true, ...updated }
  expect(() => createAuth({ database, phoneNumber, password })).toThrow(updatedMessage)
  expect(() => createAuth({ database, oauth: { acme }, passkey })).toThrow(deletedMessage)
  // Also while it's off, because the types refuse that too.
  const off = { enabled: false, ...deleted }
  expect(() => createAuth({ database, oauth: { acme }, passkey: off })).toThrow(deletedMessage)

  createAuth({ database, emailAddress, password, passkey })

  createUntyped({
    emailAddress: undefined,
    phoneNumber,
    password: { sendPasswordUpdatedEmail: undefined }
  })

  // TypeScript allows the ones of twoFactor, because they can go to an address from a provider.
  const sendTwoFactorRegisteredNotificationEmail = send

  createAuth({
    database,
    phoneNumber,
    password: { twoFactor: { totp, sendTwoFactorRegisteredNotificationEmail } },
    oauth: { acme }
  })

  const twoFactor = { totp, sendTwoFactorRegisteredNotificationEmail }
  const options = { database, phoneNumber, password: { twoFactor }, oauth: { acme } }

  expect(createSharedServer(options).twoFactorNotifications).toMatchObject({
    sendTwoFactorRegisteredNotificationEmail: expect.any(Function)
  })
})

test("the database is required", () => {
  // @ts-expect-error there are no options
  expect(() => createAuth()).toThrow("createAuth needs an object with your options")
  // @ts-expect-error database is missing
  expect(() => createAuth({ emailAddress, password: true })).toThrow("database must be { db }")

  expect(() =>
    // @ts-expect-error db is missing
    createAuth({ database: { plural: true }, emailAddress, password: true })
  ).toThrow("database.db must be your Drizzle connection")
})

test("the database needs the functions that run queries, and they aren't called", () => {
  const call = vi.fn()
  const d1 = { prepare: call, batch: call, exec: call, withSession: call, dump: call }

  // @ts-expect-error it's the binding, without drizzle()
  expect(() => createAuth({ database: { db: d1 }, emailAddress, password: true })).toThrow(
    "database.db must be your Drizzle connection, but it has no all function"
  )

  expect(() =>
    // @ts-expect-error transaction is missing
    createAuth({ database: { db: { execute: call } }, emailAddress, password: true })
  ).toThrow("database.db must be your Drizzle connection, but it has no transaction function")

  expect(() =>
    // @ts-expect-error the other functions are missing
    createAuth({ database: { findOne: call, findMany: call }, emailAddress, password: true })
  ).toThrow("database must be a database adapter, but it has no count function")

  const sqlite = { all: call, run: call, transaction: call }
  createAuth({ database: { db: sqlite }, emailAddress, password: true })
  createUntyped({ database: { db: { execute: call, transaction: call } } })
  expect(call).not.toHaveBeenCalled()
})

test("the database only needs the functions that are used", () => {
  const call = vi.fn()
  // The type of Postgres also has refreshMaterializedView, to tell it from SQLite.
  createUntyped({ database: { db: { execute: call, transaction: call } } })
  const rows = async () => []
  const message = (name: string) => `createAuthDatabase needs a ${name} function`
  // @ts-expect-error query is missing
  expect(() => createAuthDatabase({ transaction: rows })).toThrow(message("query"))
  // @ts-expect-error transaction is missing
  expect(() => createAuthDatabase({ query: rows })).toThrow(message("transaction"))
  // @ts-expect-error a string
  expect(() => createAuthDatabase({ query: "a", transaction: rows })).toThrow(message("query"))

  // It would run as SQLite.
  expect(() =>
    // @ts-expect-error it's postgresql
    createAuthDatabase({ query: rows, transaction: rows, dialect: "postgres" })
  ).toThrow("dialect in createAuthDatabase must be sqlite or postgresql")

  class Driver {
    query = rows
    async transaction() {
      return []
    }
  }

  // Naming everything another way would find none of the tables.
  for (const name of ["plural", "camelCase"]) {
    const options = { query: rows, transaction: rows, [name]: text }

    expect(() => createAuthDatabase(options)).toThrow(
      `${name} in createAuthDatabase must be true or false`
    )
  }

  createAuth({ ...base, database: createAuthDatabase(new Driver()) })
  createAuthDatabase({ query: rows, transaction: rows, dialect: "postgresql" })
})

test("basePath has to be a path", () => {
  const message = "basePath must be a path such as /api/auth, or empty for the root"
  // @ts-expect-error a number
  expect(() => createAuth({ ...base, basePath: 123 })).toThrow(message)
  // No request would match it.
  expect(() => createAuth({ ...base, basePath: "api/auth" })).toThrow(message)

  // The browser would send //action to another host, and the others never match the path of a request.
  for (const basePath of [
    "/",
    "//a.com",
    "/\\a.com",
    "/\t/a.com",
    "https://a.com/auth",
    "/auth?a=b",
    "/auth#a",
    "/a/../b",
    "/a b",
    "/ä",
    " /auth"
  ]) {
    expect(() => createAuth({ ...base, basePath })).toThrow(message)
    expect(() => createAuthClient({ basePath })).toThrow(message)
  }

  for (const basePath of ["/auth", "/auth/", "/%20/auth", ""]) {
    expect(createSharedServer({ ...base, basePath }).basePath).toBe(basePath)
    createAuthClient({ basePath })
  }

  const basePath: string | undefined = undefined
  expect(createSharedServer({ ...base, basePath } as AuthOptions).basePath).toBe("/api/auth")
})

test("authorizationParams has any names, but only strings", async () => {
  const path = "oauth.acme.authorizationParams"

  expect(() =>
    // @ts-expect-error a string
    createAuth({ database, oauth: { acme: { ...acme, authorizationParams: "prompt=login" } } })
  ).toThrow(`${path} must be an object, such as { prompt: "login" }`)

  expect(() =>
    // @ts-expect-error a number
    createAuth({ database, oauth: { acme: { ...acme, authorizationParams: { max_age: 60 } } } })
  ).toThrow(`${path}.max_age must be a string`)

  // Their entries would be ignored, or have other names.
  for (const params of [new URLSearchParams("prompt=login"), new Map(), ["prompt=login"], true]) {
    expect(() =>
      createUntyped({ oauth: { acme: { ...acme, authorizationParams: params } } })
    ).toThrow(`${path} must be an object`)
  }

  createAuth({
    database,
    oauth: { acme: { ...acme, authorizationParams: { prompt: "login", "a.b": "", 1: "c" } } }
  })

  // A build may not have the variable, and the provider must never get "undefined".
  const authorizationParams = { audience: process.env.MISSING_AUDIENCE! }

  const app = await createTestApp({
    methods: ["oauth"],
    oauth: { acme: { ...acme, authorizationParams } }
  })

  expect(await app.openBrowser().run("start_oauth_signin", { provider: "acme" })).toBe(
    "unexpected_error"
  )

  expect(JSON.stringify(app.logs)).toContain(`${path}.audience is not set`)
})

test("jwt takes text, also while it's off", () => {
  const keyMessage = "jwt.key must be a string or a list of strings"

  // @ts-expect-error a list
  expect(() => createAuth({ ...base, jwt: { key, issuer: ["https://a.com"] } })).toThrow(
    "jwt.issuer must be a URL"
  )

  // @ts-expect-error a number
  expect(() => createAuth({ ...base, jwt: { key: 1 } })).toThrow(keyMessage)
  // @ts-expect-error a number
  expect(() => createAuth({ ...base, jwt: { enabled: false, key: 1 } })).toThrow(keyMessage)
  // @ts-expect-error a number in a list
  expect(() => createAuth({ ...base, jwt: { enabled: false, key: [key, 1] } })).toThrow(keyMessage)

  // Its host is in the public address of the keys, and all of it is in every JWT.
  for (const issuer of [
    ...misleadingURLs,
    "http:evil.com",
    "urn:a b",
    "urn:a\\b",
    "javascript://a.com",
    "javascript:alert(1)",
    "data:text/html,a",
    "file:etc/passwd",
    "blob:https://a.com/id",
    "blob:https://user:secret@a.com/id",
    "ftp:user:secret@example.com",
    "ftp:example.com:99999",
    "ws:user:secret@example.com",
    "ws:localhost:bad",
    "ws:[]",
    " urn:example:auth"
  ]) {
    expect(() => createAuth({ ...base, jwt: { key, issuer } })).toThrow(
      new Error("jwt.issuer must be a URL, such as https://example.com")
    )
  }

  for (const issuer of [
    "https://a.com/api/auth",
    "urn:example:auth",
    "did:web:a.com",
    "ftp://a.com"
  ]) {
    createAuth({ ...base, jwt: { key, issuer } })
  }

  const missing = process.env.MISSING_KEY!
  createAuth({ ...base, jwt: false })
  createAuth({ ...base, jwt: { key: missing } })

  // What the key is only matters once it's on.
  for (const value of [undefined, missing, "", "short", key, [], [key, "short"], [missing]]) {
    createUntyped({ jwt: { enabled: false, key: value } })
  }
})

test("switches only take true and false", () => {
  // Any comes from JSON or an environment variable, for example. "false" would count as on.
  const configs: [string, () => unknown][] = [
    [
      "passkey.allowPasskeyOnly",
      () => createAuth({ ...base, passkey: { allowPasskeyOnly: text } })
    ],
    [
      "session.accountSwitching",
      () => createAuth({ ...base, session: { accountSwitching: text } })
    ],
    ["logs.requestEvent", () => createAuth({ ...base, logs: { requestEvent: text } })],
    [
      "oauth.acme.enabled",
      () => createAuth({ ...base, oauth: { acme: { ...acme, enabled: text } } })
    ],
    [
      "oauth.acme.automaticLinking",
      () => createAuth({ ...base, oauth: { acme: { ...acme, automaticLinking: text } } })
    ],
    [
      "password.twoFactor.allowRememberDevice",
      () => createAuth({ ...base, password: { twoFactor: { totp, allowRememberDevice: text } } })
    ]
  ]

  for (const [name, create] of configs) {
    expect(create).toThrow(`${name} must be true or false`)
  }

  for (const value of [true, false, undefined]) {
    createUntyped({
      passkey: { allowPasskeyOnly: value },
      session: { accountSwitching: value },
      logs: { requestEvent: value },
      oauth: { acme: { ...acme, enabled: value, automaticLinking: value } },
      password: { twoFactor: { totp, allowRememberDevice: value } }
    })
  }

  // @ts-expect-error a string
  expect(() => createAuth({ ...base, allowSignup: "false" })).toThrow(
    "allowSignup must be true, false or a function"
  )

  // @ts-expect-error a string
  expect(() => createAuth({ ...base, allowSignin: "false" })).toThrow(
    "allowSignin must be true, false or a function"
  )

  createAuth({ ...base, allowSignup: false, allowSignin: () => true })
})

test("functions have to be functions, and aren't called", () => {
  const notFunctions: [string, object][] = [
    ["setCookie", { setCookie: true }],
    ["onSignup", { onSignup: "a" }],
    ["onSignin", { onSignin: {} }],
    ["onAccountDeleted", { onAccountDeleted: true }],
    ["password.validate", { password: { validate: true } }],
    ["password.sendPasswordUpdatedEmail", { password: { sendPasswordUpdatedEmail: true } }],
    [
      "password.twoFactor.sendRecoveryCodeUsedNotificationEmail",
      { password: { twoFactor: { totp, sendRecoveryCodeUsedNotificationEmail: true } } }
    ],
    [
      "passkey.sendAccountRecoveredNotificationEmail",
      { passkey: { sendAccountRecoveredNotificationEmail: true } }
    ],
    [
      "emailAddress.sendSignedInNotificationEmail",
      { emailAddress: { sendCode: send, sendSignedInNotificationEmail: true } }
    ]
  ]

  for (const [name, options] of notFunctions) {
    expect(() => createUntyped(options)).toThrow(`${name} must be a function`)
  }

  const call = vi.fn()

  createAuth({
    database,
    emailAddress: { sendCode: call, sendSignedInNotificationEmail: call },
    phoneNumber: { sendCode: call },
    password: { validate: call, sendPasswordUpdatedEmail: call },
    oauth: { acme: { ...acme, getUser: call } },
    allowSignup: call,
    allowSignin: call,
    onSignup: call,
    onSignin: call,
    onAccountDeleted: call,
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
  // @ts-expect-error a number
  expect(() => createAuth({ ...base, session: 60 })).toThrow("session must be an object")
  // @ts-expect-error a string
  expect(() => createAuth({ ...base, cookies: "a" })).toThrow("cookies must be an object")

  // @ts-expect-error a string
  expect(() => createAuth({ ...base, applicationActions: "export_data" })).toThrow(
    "applicationActions must be a list of names"
  )

  // @ts-expect-error a string
  expect(() => createAuth({ ...base, trustedOrigins: "https://a.com" })).toThrow(
    "trustedOrigins must be a list of URLs"
  )

  // Its fields would be ignored, so sessions would never end.
  // @ts-expect-error a list
  expect(() => createAuth({ ...base, session: [{ maxAge: 86400 }] })).toThrow(
    "session must be a plain object"
  )
})

// Each has a switch or setting that is misspelled. Ignoring it would leave the option on, for example.
test.each<[string, object, (option: unknown) => object]>([
  ["session", { maxage: 60 }, (session) => ({ session })],
  ["cookies", { prefx: "a" }, (cookies) => ({ cookies })],
  ["logs", { requestEvents: true }, (logs) => ({ logs })],
  ["jwt", { key, enable: false }, (jwt) => ({ jwt })],
  [
    "emailAddress",
    { sendCode: send, sendSignedInEmail: send },
    (option) => ({ emailAddress: option })
  ],
  ["phoneNumber", { sendCode: send, enabled: false }, (option) => ({ phoneNumber: option })],
  ["password", { enable: false }, (password) => ({ password })],
  ["password.reset", { email: true }, (reset) => ({ password: { reset } })],
  [
    "password.twoFactor",
    { emailAddress: true, enable: false },
    (twoFactor) => ({ password: { twoFactor } })
  ],
  [
    "password.twoFactor.totp",
    { ...totp, enabled: false },
    (totp) => ({ password: { twoFactor: { totp } } })
  ],
  [
    "password.twoFactor.identityVerification",
    { email: true },
    (identityVerification) => ({ password: { twoFactor: { totp, identityVerification } } })
  ],
  ["signinCode", { email: true }, (signinCode) => ({ signinCode })],
  ["passkey", { enable: false }, (passkey) => ({ passkey })],
  ["username", { enable: false }, (username) => ({ username })],
  ["oauth.acme", { ...acme, automaticLinkng: false }, (acme) => ({ oauth: { acme } })]
])("%s has to be a plain object", (name, fields, configure) => {
  const values = [
    Object.assign(new (class Settings {})(), fields),
    Object.create(fields),
    Object.assign([], fields),
    Object.assign(new Map(), fields),
    Object.assign(() => {}, fields)
  ]

  for (const value of values) {
    expect(() => createUntyped(configure(value))).toThrow(
      // A provider that isn't an object has another error.
      name === "oauth.acme" && typeof value === "function"
        ? "oauth.acme must be a provider"
        : `${name} must be a plain object, not a class, list or function`
    )
  }

  for (const value of [fields, Object.assign(Object.create(null), fields)]) {
    expect(() => createUntyped(configure(value))).toThrow(`Unknown option "${name}.`)
  }
})

test("finds settings that aren't enumerable", () => {
  const reset = Object.defineProperty({}, "email", { value: true })

  expect(() => createAuth({ database, emailAddress, phoneNumber, password: { reset } })).toThrow(
    'Unknown option "password.reset.email"'
  )

  const known = Object.defineProperty({}, "emailAddress", { value: true })
  const options = { database, emailAddress, phoneNumber, password: { reset: known } }
  const { passwordResetChannels } = createSharedServer(options)
  expect(passwordResetChannels).toEqual({ emailAddress: true, phoneNumber: false })
})

test("uses the values that were checked", () => {
  const reads: Record<string, number> = {}

  // Each getter only has its value once.
  const once = (path: string, settings: object): object =>
    Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(settings).map(([name, value]) => [
          name,
          {
            enumerable: true,
            get() {
              const key = `${path}${name}`
              reads[key] = (reads[key] ?? 0) + 1
              return reads[key] === 1 ? value : "again"
            }
          }
        ])
      )
    )

  const shared = createSharedServer(
    once("", {
      database: once("database.", {
        db: { all: send, run: send, transaction: send },
        plural: true
      }),
      emailAddress: once("emailAddress.", { sendCode: send }),
      password: once("password.", {
        reset: once("reset.", { enabled: false }),
        twoFactor: once("twoFactor.", { totp: once("totp.", totp), allowRememberDevice: true })
      }),
      jwt: once("jwt.", { key, algorithm: "HS256" }),
      session: once("session.", { expiresIn: 60, accountSwitching: true }),
      logs: once("logs.", { actionResult: true }),
      cookies: once("cookies.", { prefix: "myapp" }),
      allowSignup: false,
      basePath: "/auth",
      rateLimit: false,
      clientIPCountryHeader: "CF-IPCountry"
    }) as AuthOptions
  )

  expect(shared).toMatchObject({
    allowSignup: false,
    allowRememberDevice: true,
    accountSwitching: true,
    basePath: "/auth",
    cookiePrefix: "myapp",
    clientIPCountryHeader: "CF-IPCountry",
    passwordResetChannels: { emailAddress: false, phoneNumber: false },
    totp
  })

  expect(Object.values(reads).every((count) => count === 1)).toBe(true)
})

test("providers are the ones that were checked", () => {
  const define = (settings: object, name: string, descriptor: PropertyDescriptor): object =>
    Object.defineProperty({ ...settings }, name, descriptor)

  const getOnce = (value: unknown) => {
    let reads = 0
    return { enumerable: true, get: () => (++reads === 1 ? value : undefined) }
  }

  // Object.keys leaves these out, but a lookup by name finds them.
  const hidden = (provider: object) =>
    ({ database, oauth: define({}, "acme", { value: provider }) }) as AuthOptions

  expect(() => createAuth(hidden({ ...acme, enabled: text }))).toThrow(
    "oauth.acme.enabled must be true or false"
  )

  const shared = createSharedServer(hidden(acme))
  expect(shared.authMethods.oauth).toBe(true)
  expect(Object.keys(shared.oauthProviders)).toEqual(["acme"])

  const off = define(acme, "enabled", getOnce(false))
  const { oauthProviders } = createSharedServer({ ...base, oauth: { acme: off } } as AuthOptions)
  expect(oauthProviders.acme!.enabled).toBe(false)
  expect(oauthProviders.acme!.enabled).toBe(false)

  const keys = [key]
  const params = define({}, "audience", getOnce("a"))

  const withKeys = define(
    { ...acme, authorizationParams: params },
    "tokenEncryptionKey",
    getOnce(keys)
  )

  const { acme: provider } = createSharedServer(hidden(withKeys)).oauthProviders
  keys[0] = ""
  expect(getOAuthEncryptionKeys("acme", provider!)).toEqual([key, acme.clientSecret])
  expect(provider!.authorizationParams).toEqual({ audience: "a" })
  expect(provider!.authorizationParams).toEqual({ audience: "a" })
})

test("functions of the app can't change the options that were checked", () => {
  const encryptionKey = [key, "b".repeat(32)]

  const changes: ((settings: any) => void)[] = [
    ({ tokenEncryptionKey }) => tokenEncryptionKey.pop(),
    ({ tokenEncryptionKey }) => (tokenEncryptionKey.length = 0),
    ({ scopes }) => scopes.push("admin"),
    ({ authorizationParams }) => (authorizationParams.prompt = "none"),
    (settings) => (settings.automaticLinking = true),
    (settings) => (settings.enabled = true),
    (settings) => (settings.tokenURL = "https://evil.com"),
    (settings) => Object.defineProperty(settings, "tokenEncryptionKey", { get: () => "" }),
    ({ totp }) => (totp.encryptionKey[0] = "short"),
    ({ totp }) => (totp.encryptionKey = undefined),
    ({ totp }) => (totp.issuer = ""),
    ({ twoFactor }) => (twoFactor.totp.issuer = "")
  ]

  function changeOptions(this: unknown): any {
    changes.forEach((change) => expect(() => change(this)).toThrow(TypeError))
  }

  const provider = {
    ...acme,
    enabled: false,
    automaticLinking: false,
    tokenEncryptionKey: [key],
    authorizationParams: { prompt: "login" },
    getUser: changeOptions
  }

  const shared = createSharedServer({
    ...base,
    password: {
      twoFactor: {
        totp: { issuer: "Example", encryptionKey },
        sendTwoFactorRegisteredNotificationEmail: changeOptions,
        sendTwoFactorDeletedNotificationEmail: changeOptions,
        sendRecoveryCodeUsedNotificationEmail: changeOptions
      },
      sendPasswordUpdatedEmail: changeOptions,
      sendPasswordRemovedEmail: changeOptions
    },
    oauth: { acme: provider }
  })

  void shared.oauthProviders.acme!.getUser("a")
  void shared.twoFactorNotifications.sendTwoFactorRegisteredNotificationEmail!("a", "totp")
  void shared.twoFactorNotifications.sendTwoFactorDeletedNotificationEmail!("a", "totp", true)
  void shared.twoFactorNotifications.sendRecoveryCodeUsedNotificationEmail!("a", 1)
  void shared.emails.sendPasswordUpdatedEmail!("a")
  void shared.emails.sendPasswordRemovedEmail!("a")

  expect(shared.oauthProviders).toEqual({ acme: { ...provider, getUser: expect.any(Function) } })
  expect(shared.totp).toEqual({ issuer: "Example", encryptionKey: [key, "b".repeat(32)] })
  expect(() => delete shared.oauthProviders.acme).toThrow(TypeError)
})

// drizzle_transactions.test.ts has the same with real connections.
test("a connection only needs the functions that the driver uses, and is read once", async () => {
  const all = vi.fn(async (_query: any) => [])
  const run = vi.fn(async (_query: any) => {})
  const execute = vi.fn(async (_query: any) => ({ rows: [] }))
  const batch = vi.fn(async (queries: any): Promise<any[]> => await Promise.all(queries))
  const transaction = vi.fn(async (callback: (tx: any) => any) => await callback({ all, run }))

  const startTransaction = vi.fn(
    async (callback: (tx: any) => Promise<any>) => await callback({ execute })
  )

  const clientBatch = vi.fn(async (_statements: any) => [{ results: [] }])
  const $client = { batch: clientBatch, prepare: () => ({ bind: () => null }) }
  const refreshMaterializedView = send

  // TypeScript allows each of them too.
  const connections: [DrizzleDatabaseOptions["db"], Mock][] = [
    [{ all, run, batch }, batch],
    [{ all, run, transaction }, transaction],
    [{ all, run, $client }, clientBatch],
    [{ execute, batch, refreshMaterializedView }, batch],
    [{ execute, transaction: startTransaction, refreshMaterializedView }, startTransaction]
  ]

  const unused = { batch: undefined, execute: undefined }

  const wrapped: [object, Mock][] = [
    [{ all, run, transaction, ...unused }, transaction],
    [{ execute, transaction: startTransaction, batch: undefined }, startTransaction]
  ]

  for (const [db, used] of [...connections, ...wrapped]) {
    used.mockClear()
    // A wrapper can forward to another connection later.
    const read = new Set<string>()

    const once = Object.defineProperties(
      {},
      Object.fromEntries(
        Object.entries(db).map(([name, value]) => [
          name,
          { get: () => (read.has(name) ? undefined : (read.add(name), value)) }
        ])
      )
    ) as (typeof connections)[number][0]

    const { database } = createSharedServer({ ...base, database: { db: once } })
    await database.transaction([{ delete: "session", where: { id: "a" } }])
    await database.findOne("session", { where: { id: "a" }, select: ["id"] })
    expect(used).toHaveBeenCalledOnce()
  }

  const query = vi.fn(async () => [])
  const transactions = vi.fn(async () => [[]])

  let reads = 0

  const adapter = createAuthDatabase({
    get query() {
      return (++reads === 1 ? query : undefined)!
    },
    transaction: transactions
  })

  await adapter.findOne("session", { where: { id: "a" }, select: ["id"] })
  expect(query).toHaveBeenCalledOnce()

  // @ts-expect-error it has no way to run a transaction
  expect(() => createAuth({ ...base, database: { db: { all, run } } })).toThrow(
    "it has no transaction function"
  )
})

test("database has to be a plain object or an adapter", () => {
  const call = vi.fn()
  const db = { all: call, run: call, transaction: call }

  class Settings {
    db = db
    camelcase = true
  }

  // The last one is the connection itself.
  for (const value of [new Settings(), [db], () => {}, "a", null, Object.create(db)]) {
    expect(() => createUntyped({ database: value })).toThrow("database must be { db }")
  }
})

test("the options have to be a plain object", () => {
  const message = "createAuth needs an object with your options"
  expect(() => createAuth([base] as any)).toThrow(message)
  expect(() => createAuth(new Map(Object.entries(base)) as any)).toThrow(message)
})

// TypeScript can't know these.
test.each<unknown>([
  "",
  "example.com",
  "localhost:3000",
  "javascript:alert(1)",
  "javascript://example.com/%0Aalert(1)",
  "data:text/html,a",
  "file:///a",
  "file://example.com/a",
  "blob:https://example.com/a",
  new URL("https://example.com"),
  1
])("%s can't be an origin", (value) => {
  expect(() => createUntyped({ origin: value })).toThrow("origin must be a URL")

  expect(() => createUntyped({ trustedOrigins: ["https://a.com", value] })).toThrow(
    "trustedOrigins[1] must be a URL"
  )
})

test("origins can be websites and apps", () => {
  const trustedOrigins = ["https://example.com/", "http://localhost:3000", "capacitor://localhost"]

  expect(createSharedServer({ ...base, trustedOrigins }).trustedOrigins).toEqual([
    "https://example.com",
    "http://localhost:3000",
    "capacitor://localhost"
  ])

  // A list can have holes, which most functions skip.
  const withHole = ["https://a.com"]
  withHole[2] = "https://b.com"

  expect(() => createAuth({ ...base, trustedOrigins: withHole })).toThrow(
    "trustedOrigins[1] must be a URL"
  )
})

test("proxy headers need a name that can be read", () => {
  const allowed = "!#$%&'*+-.^_`|~aZ0"
  expect(new Headers().get(allowed)).toBeNull()

  for (const name of ["clientIPAddressHeader", "clientIPCountryHeader"]) {
    for (const value of ["X-Real-IP: ", "X Real IP", "X-Réal-IP", "a\n", 1, ["X-Real-IP"]]) {
      expect(() => createUntyped({ [name]: value })).toThrow(
        `${name} must be the name of a header, such as X-Real-IP`
      )
    }

    createUntyped({ [name]: "CF-Connecting-IP" })
    createUntyped({ [name]: allowed })
    createUntyped({ [name]: undefined })
  }

  // An empty one would throw on every request, but the country is optional.
  expect(() => createAuth({ ...base, clientIPAddressHeader: "" })).toThrow("clientIPAddressHeader")
  createAuth({ ...base, clientIPCountryHeader: "" })

  // These would turn the country off, and the CLI would remove its column.
  for (const value of [false, 0]) {
    expect(() => createUntyped({ clientIPCountryHeader: value })).toThrow("clientIPCountryHeader")
  }
})

test("a log that is undefined keeps its default", () => {
  const debug = process.env.AUTH_TS_MISSING === "true" ? true : undefined
  const options = { ...base, logs: { internalError: debug, requestEvent: debug } } as AuthOptions

  expect(createSharedServer(options).logging).toMatchObject({
    internalError: true,
    requestEvent: false
  })
})

test("null counts as left out for whole options", () => {
  const names = "phoneNumber username passkey signinCode oauth jwt session cookies logs setCookie"

  const leftOut = createSharedServer(base)
  const options = { ...base, ...Object.fromEntries(names.split(" ").map((name) => [name, null])) }
  const { authMethods, session, logging, jwt } = createSharedServer(options as AuthOptions)

  expect({ authMethods, session, logging, jwt }).toEqual({
    authMethods: leftOut.authMethods,
    session: leftOut.session,
    logging: leftOut.logging,
    jwt: null
  })
})

test("reset keeps its default and its choices", () => {
  const base = { database, emailAddress, phoneNumber } as const

  const getChannels = (options: AuthOptions) => {
    const { passwordResetChannels } = createSharedServer(options)
    return [passwordResetChannels.emailAddress, passwordResetChannels.phoneNumber]
  }

  const both = { emailAddress: true, phoneNumber: true }
  const email = { emailAddress: true, phoneNumber: false }
  expect(getChannels({ ...base, password: {} })).toEqual([true, true])
  expect(getChannels({ ...base, password: { reset: true } })).toEqual([true, true])
  expect(getChannels({ ...base, password: { reset: both } })).toEqual([true, true])
  expect(getChannels({ ...base, password: { reset: email } })).toEqual([true, false])
  expect(getChannels({ ...base, password: { reset: false } })).toEqual([false, false])

  createAuth({ ...base, password: {} })
  createAuth({ ...base, password: { reset: false } })
  createAuth({ ...base, password: { reset: email } })
})

describe("unknown options", () => {
  const passwordOptions =
    "enabled, reset, validate, twoFactor, sendPasswordUpdatedEmail, sendPasswordRemovedEmail"

  // The names are only compared exactly, so it doesn't matter how close they are to an option.
  test.each<[object, string]>([
    [{ banana: 1 }, 'Unknown option "banana"'],
    [{ banana: undefined }, 'Unknown option "banana"'],
    [{ auth: {} }, 'Unknown option "auth"'],
    [{ log: send }, 'Unknown option "log"'],
    [{ allowSignups: false }, 'Unknown option "allowSignups"'],
    [{ onSignIn: send }, 'Unknown option "onSignIn"'],
    [{ reset: false }, 'Unknown option "reset"'],
    [
      { password: { resett: false } },
      `Unknown option "password.resett". password takes ${passwordOptions}`
    ],
    [
      { password: { banana: {} } },
      `Unknown option "password.banana". password takes ${passwordOptions}`
    ],
    [
      { signinCode: { banana: true } },
      'Unknown option "signinCode.banana". signinCode takes enabled, emailAddress, phoneNumber'
    ],
    [{ username: { banana: true } }, 'Unknown option "username.banana". username takes enabled'],
    [{ cookies: { banana: "a" } }, 'Unknown option "cookies.banana". cookies takes prefix, domain'],
    [
      { password: { twoFactor: { totp: { ...totp, banana: "a" } } } },
      'Unknown option "password.twoFactor.totp.banana". password.twoFactor.totp takes issuer, encryptionKey'
    ],
    [
      { database: { db: {}, banana: true } },
      'Unknown option "database.banana". database takes db, id, plural, camelCase'
    ],
    [{ emailAddress: { ...emailAddress, banana: 1 } }, 'Unknown option "emailAddress.banana"'],
    [{ phoneNumber: { ...phoneNumber, banana: 1 } }, 'Unknown option "phoneNumber.banana"'],
    [{ password: { reset: { banana: 1 } } }, 'Unknown option "password.reset.banana"'],
    [{ password: { twoFactor: { banana: 1 } } }, 'Unknown option "password.twoFactor.banana"'],
    [
      { password: { twoFactor: { totp, identityVerification: { banana: 1 } } } },
      'Unknown option "password.twoFactor.identityVerification.banana"'
    ],
    [{ passkey: { banana: 1 } }, 'Unknown option "passkey.banana"'],
    [{ session: { banana: 1 } }, 'Unknown option "session.banana"'],
    [{ jwt: { key, banana: 1 } }, 'Unknown option "jwt.banana"'],
    [{ logs: { banana: 1 } }, 'Unknown option "logs.banana"'],
    [{ oauth: { acme: { ...acme, banana: 1 } } }, 'Unknown option "oauth.acme.banana"'],
    // Also while it's off.
    [{ password: { enabled: false, banana: 1 } }, 'Unknown option "password.banana"'],
    [{ oauth: { acme: { ...acme, enabled: false, banana: 1 } } }, '"oauth.acme.banana"'],
    // These are options somewhere else.
    [{ totp }, 'Unknown option "totp"'],
    [{ passkey: true, allowPasskeyOnly: true }, 'Unknown option "allowPasskeyOnly"'],
    [{ accountSwitching: true }, 'Unknown option "accountSwitching"'],
    [{ oauth: { acme }, automaticLinking: false }, 'Unknown option "automaticLinking"'],
    [{ password: { totp } }, 'Unknown option "password.totp"'],
    [{ passkey: { sendSignedInNotificationEmail: send } }, "sendSignedInNotificationEmail"]
  ])("%j", (options, message) => {
    expect(() => createUntyped(options)).toThrow(message)
  })

  test("are refused in a literal by TypeScript, and in a variable when the app starts", () => {
    const twoFactor = { emailAddress: true }

    // @ts-expect-error it's in password
    expect(() => createAuth({ ...base, twoFactor })).toThrow('Unknown option "twoFactor"')
    const misplaced = { ...base, twoFactor }
    expect(() => createAuth(misplaced)).toThrow('Unknown option "twoFactor"')
    createAuth({ ...base, password: { twoFactor } })

    // Resets would stay on, by email and by text.
    const message = 'Unknown option "password.resett"'

    expect(() =>
      // @ts-expect-error it's reset
      createAuth({ database, emailAddress, phoneNumber, password: { resett: false } })
    ).toThrow(message)

    const password = { enabled: true, resett: false }
    expect(() => createAuth({ database, emailAddress, phoneNumber, password })).toThrow(message)

    // @ts-expect-error it isn't an option
    expect(() => createAuth({ ...base, session: { banana: 1 } })).toThrow('"session.banana"')
    const session = { expiresIn: 60, banana: 1 }
    expect(() => createAuth({ ...base, session })).toThrow('"session.banana"')
  })

  test("don't include what belongs to the app", () => {
    // These have names or fields of the app's own, and some refer back to themselves.
    const client: Record<string, unknown> = { banana: 1 }
    client.client = client
    const call = Object.assign(vi.fn(), client)
    const adapter = Object.assign(new DocumentDatabase(), client)
    const db = { all: call, run: call, transaction: call, ...client }

    const oauth = {
      banana: { ...acme, authorizationParams: { banana: "a", reset: "a" }, getUser: call }
    }

    createAuth({ database: adapter, oauth })
    createAuth({ database: { db }, emailAddress: { sendCode: call }, password: true })
    createUntyped({ password: { validate: call }, rateLimit: call, onSignup: call })
    expect(call).not.toHaveBeenCalled()
  })
})
