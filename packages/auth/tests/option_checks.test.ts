import { describe, expect, expectTypeOf, test, vi } from "vitest"
import { type AuthOptions, createAuth } from "../src/index"
import { getProviderUser } from "../src/oauth"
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

test("notices without emailAddress don't stop the app", () => {
  const sendPasskeyDeletedNotificationEmail = send

  // @ts-expect-error there's nowhere to send it. The rest of the setup works, so it still starts.
  createAuth({
    database,
    phoneNumber,
    signinCode: true,
    passkey: { sendPasskeyDeletedNotificationEmail }
  })

  // TypeScript allows it in a variable.
  const passkey = { allowPasskeyOnly: true, sendPasskeyDeletedNotificationEmail }
  createAuth({ database, phoneNumber, signinCode: true, passkey })

  expect(createSharedServer({ database, phoneNumber, signinCode: true, passkey }).emails).toEqual(
    {}
  )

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
    sendTwoFactorRegisteredNotificationEmail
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
    "session must be an object"
  )
})

test.each(["session", "cookies", "logs"])("%s has to be a plain object", (name) => {
  for (const value of [[], [{}], new Map(), new Date(), new (class Options {})()]) {
    expect(() => createUntyped({ [name]: value })).toThrow(`${name} must be an object`)
  }

  createUntyped({ [name]: {} })
  createUntyped({ [name]: Object.create(null) })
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

describe("misspelled options", () => {
  test.each<[object, string]>([
    [{ allowSignups: false }, "allowSignups isn't an option. Did you mean allowSignup?"],
    [{ onSignIn: send }, "onSignIn isn't an option. Did you mean onSignin?"],
    [{ emailAddres: emailAddress }, "Did you mean emailAddress?"],
    [{ emailAddress: { sendCodes: send } }, "emailAddress.sendCodes isn't an option"],
    [{ password: { enable: false } }, "password.enable isn't an option. Did you mean enabled?"],
    [{ password: { twofactor: { totp } } }, "Did you mean twoFactor?"],
    [
      { password: { twoFactor: { totp, enable: false } } },
      "password.twoFactor.enable isn't an option"
    ],
    [{ password: { twoFactor: { totp: { ...totp, issur: "a" } } } }, "Did you mean issuer?"],
    [{ passkey: { allowPasskeyOnyl: true } }, "Did you mean allowPasskeyOnly?"],
    [{ username: { enabledd: false } }, "username.enabledd isn't an option"],
    [{ session: { accountSwitchng: true } }, "Did you mean accountSwitching?"],
    [{ jwt: { key, algoritm: "ES256" } }, "Did you mean algorithm?"],
    [{ cookies: { prefx: "myapp" } }, "cookies.prefx isn't an option. Did you mean prefix?"],
    [{ logs: { requestEvents: true } }, "Did you mean requestEvent?"],
    [{ database: { db: {}, camelcase: true } }, "Did you mean camelCase?"],
    [{ oauth: { acme: { ...acme, enable: false } } }, "oauth.acme.enable isn't an option"],
    [{ oauth: { acme: { ...acme, callbackUrl: "" } } }, "Did you mean callbackURL?"],
    [
      { oauth: { acme: { ...acme, scope: [] } } },
      "oauth.acme.scope isn't an option. Did you mean scopes?"
    ]
  ])("%j", (options, message) => {
    expect(() => createUntyped(options)).toThrow(message)
  })

  test("are also found in a variable, where TypeScript allows other fields", () => {
    const session = { expiresIn: 60, accountSwitchng: true }
    expect(() => createAuth({ ...base, session })).toThrow("Did you mean accountSwitching?")
  })

  test("a misspelled reset doesn't leave password resets on", () => {
    const message = "password.resett isn't an option. Did you mean reset?"

    expect(() =>
      // @ts-expect-error it's reset
      createAuth({ database, emailAddress, phoneNumber, password: { resett: false } })
    ).toThrow(message)

    // @ts-expect-error it's reset
    expect(() => createAuth({ database, emailAddress, password: { resett: false } })).toThrow(
      message
    )

    // TypeScript allows it in a variable.
    const password = { enabled: true, resett: false }
    expect(() => createAuth({ database, emailAddress, phoneNumber, password })).toThrow(message)

    for (const name of ["Reset", "rset", "rezet", "erset"]) {
      expect(() => createUntyped({ password: { [name]: false } })).toThrow(
        `password.${name} isn't an option. Did you mean reset?`
      )
    }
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

  test("the app's own fields stay allowed", () => {
    const own = {
      note: "a",
      mailer: {},
      appName: "Test",
      version: 1,
      logo: "a",
      key: "a",
      auth: {},
      log: send,
      reset: false,
      identityVerification: {},
      twoFactorHint: "a"
    }

    const provider = { ...acme, ...own, label: "Acme" }
    const logs = { requestEvent: true, ...own }
    const passwordWithFields = { ...own, reset: true }

    const options = {
      ...own,
      database,
      emailAddress: { ...emailAddress, ...own },
      password: passwordWithFields,
      oauth: { acme: provider },
      logs
    }

    createAuth(options)
  })

  test("functions of another option stay allowed, but aren't used", () => {
    const passkey = { enabled: true, sendSignedInNotificationEmail: send }
    const { emails } = createSharedServer({ ...base, passkey })
    expect(emails.sendSignedInNotificationEmail).toBeUndefined()
  })
})

describe("options in the wrong place", () => {
  test("twoFactor belongs in password", () => {
    const message = "twoFactor isn't an option. Did you mean password.twoFactor?"
    const twoFactor = { emailAddress: true }
    // @ts-expect-error it's in password
    expect(() => createAuth({ database, emailAddress, password: true, twoFactor })).toThrow(message)
    // TypeScript allows it in a variable, and two-step verification would stay off.
    const options = { database, emailAddress, password: true, twoFactor }
    expect(() => createAuth(options)).toThrow(message)

    createAuth({ database, emailAddress, password: { twoFactor } })
  })

  test("so do the others that can't mean anything else", () => {
    // @ts-expect-error it's in twoFactor
    expect(() => createAuth({ ...base, password: { reset: true, totp } })).toThrow(
      "password.totp isn't an option. Did you mean password.twoFactor.totp?"
    )

    expect(() =>
      createAuth({
        ...base,
        // @ts-expect-error it's in twoFactor
        password: { twoFactor: { totp }, allowRememberDevice: true }
      })
    ).toThrow("Did you mean password.twoFactor.allowRememberDevice?")

    // @ts-expect-error it's in passkey
    expect(() => createAuth({ ...base, passkey: true, allowPasskeyOnly: true })).toThrow(
      "allowPasskeyOnly isn't an option. Did you mean passkey.allowPasskeyOnly?"
    )

    // @ts-expect-error it's in session
    expect(() => createAuth({ ...base, accountSwitching: true })).toThrow(
      "accountSwitching isn't an option. Did you mean session.accountSwitching?"
    )

    // @ts-expect-error each provider has its own
    expect(() => createAuth({ ...base, oauth: { acme }, automaticLinking: false })).toThrow(
      "automaticLinking isn't an option. Did you mean automaticLinking in a provider of oauth?"
    )

    createAuth({
      ...base,
      password: { twoFactor: { totp, allowRememberDevice: true } },
      passkey: { allowPasskeyOnly: true },
      session: { accountSwitching: true },
      oauth: { acme: { ...acme, automaticLinking: false } }
    })
  })
})
