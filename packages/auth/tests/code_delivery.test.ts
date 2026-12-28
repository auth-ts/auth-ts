import { describe, expect, test, vi } from "vitest"
import type { ActionName } from "../src/client"
import {
  type AuthOptions,
  createAuth,
  type EmailCodeDelivery,
  type EmailCodePurpose,
  type PhoneCodeDelivery,
  type PhoneCodePurpose
} from "../src/index"
import { createSharedServer } from "../src/server"
import {
  advanceTime,
  type Browser,
  createTestApp,
  expectOk,
  getUserId,
  minute,
  password,
  signInWithOAuth,
  signUp,
  type TestApp,
  type TestAppOptions,
  verifyIdentityWithEmailCode
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import {
  setTwoFactorMethods,
  verifySecondStep,
  verifyTwoFactorRegistration
} from "./helpers/two_factor"

const emailAddress = "user@example.com"
const phoneNumber = "+14155550123"
const contacts = { emailAddress, phoneNumber }
const channels = ["emailAddress", "phoneNumber"] as const
type Channel = (typeof channels)[number]

type Delivery = (EmailCodeDelivery | PhoneCodeDelivery) & { channel: Channel }

interface DeliveryApp {
  app: TestApp
  deliveries: Delivery[]
}

// Keeps what each sendCode received. The test app also checks that the request is the exact one that is
// being handled.
async function createDeliveryApp(options: TestAppOptions = {}): Promise<DeliveryApp> {
  const deliveries: Delivery[] = []

  const app = await createTestApp({
    phoneNumber: true,
    rateLimit: false,
    ...options,
    changeOptions(given) {
      const changed = options.changeOptions?.(given) ?? given
      const { emailAddress: email, phoneNumber: phone } = changed

      return {
        ...changed,
        ...(email && {
          emailAddress: {
            ...email,
            async sendCode(delivery) {
              deliveries.push({ channel: "emailAddress", ...delivery })
              await email.sendCode(delivery)
            }
          }
        }),
        ...(phone && {
          phoneNumber: {
            ...phone,
            async sendCode(delivery) {
              deliveries.push({ channel: "phoneNumber", ...delivery })
              await phone.sendCode(delivery)
            }
          }
        })
      } as AuthOptions
    }
  })

  return { app, deliveries }
}

async function signUpWithBoth(app: TestApp, options?: Parameters<typeof signUp>[2]) {
  const browser = app.openBrowser()
  await signUp(app, browser, { emailAddress, ...options })
  await app.database.query(`UPDATE user SET phone_number = '${phoneNumber}'`)
  advanceTime(minute)
  return browser
}

const short = { emailAddress: "email", phoneNumber: "phone" } as const

type Flow = (options: { app: TestApp; channel: Channel }) => Promise<{
  browser: Browser
  // What sends the first code, and what sends it again.
  actions: [ActionName, ActionName]
  values?: Record<string, string | undefined>
  to?: string
}>

const twoFactorMethods = { emailAddress: "email_code", phoneNumber: "phone_code" } as const

const flows: [purpose: EmailCodePurpose | "phone_number_update", name: string, Flow][] = [
  [
    "signup",
    "signing up",
    async ({ app, channel }) => ({
      browser: app.openBrowser(),
      actions: [
        "start_signup",
        channel === "emailAddress"
          ? "send_signup_email_address_verification_code"
          : "send_signup_phone_number_verification_code"
      ],
      values: { [channel]: contacts[channel] }
    })
  ],
  [
    "signin",
    "signing in with a code",
    async ({ app, channel }) => {
      await signUpWithBoth(app)
      const action = `start_${short[channel]}_code_signin` as const

      return {
        browser: app.openBrowser(),
        actions: [action, action],
        values: { [channel]: contacts[channel] }
      }
    }
  ],
  [
    "password_reset",
    "resetting a password",
    async ({ app, channel }) => {
      await signUpWithBoth(app)

      return {
        browser: app.openBrowser(),
        actions: ["start_password_reset", "start_password_reset"],
        values: { [channel]: contacts[channel] }
      }
    }
  ],
  [
    "identity_verification",
    "confirming it's the user",
    async ({ app, channel }) => {
      const browser = await signUpWithBoth(app)
      await expectOk(browser.run("start_account_deletion"))
      const action = `issue_identity_verification_${short[channel]}_code` as const
      return { browser, actions: [action, action] }
    }
  ],
  [
    "two_factor",
    "setting up the second step",
    async ({ app, channel }) => {
      const browser = await signUpWithBoth(app)
      await expectOk(browser.run("start_two_factor_registration"))
      await verifyIdentityWithEmailCode(app, browser)
      const action = `issue_two_factor_registration_${short[channel]}_code` as const
      return { browser, actions: [action, action] }
    }
  ],
  [
    "two_factor",
    "the second step of a sign-in",
    async ({ app, channel }) => {
      await signUpWithBoth(app)
      await setTwoFactorMethods(app, [twoFactorMethods[channel]])
      const browser = app.openBrowser()

      expect(await browser.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
      const action = `issue_two_factor_verification_${short[channel]}_code` as const
      return { browser, actions: [action, action] }
    }
  ]
]

const updateFlow: Flow = async ({ app, channel }) => {
  const browser = await signUpWithBoth(app)
  const isEmail = channel === "emailAddress"

  await expectOk(browser.run(isEmail ? "start_email_address_update" : "start_phone_number_update"))

  await verifyIdentityWithEmailCode(app, browser)

  return isEmail
    ? {
        browser,
        actions: [
          "set_email_address_update_new_email_address",
          "send_email_address_update_new_email_address_verification_code"
        ],
        values: { newEmailAddress: "new@example.com" },
        to: "new@example.com"
      }
    : {
        browser,
        actions: [
          "set_phone_number_update_new_phone_number",
          "send_phone_number_update_new_phone_number_verification_code"
        ],
        values: { newPhoneNumber: "+14155550199" },
        to: "+14155550199"
      }
}

const cases = channels.flatMap((channel) =>
  [
    ...flows,
    [
      channel === "emailAddress" ? "email_address_update" : "phone_number_update",
      "changing the contact",
      updateFlow
    ] as (typeof flows)[number]
  ].map(([purpose, name, flow]) => ({ channel, purpose, name, flow }))
)

test.each(cases)(
  "$channel.sendCode gets $purpose and the request of each call when $name",
  async ({ channel, purpose, flow }) => {
    const { app, deliveries } = await createDeliveryApp({
      twoFactor: { methods: ["email_code", "phone_code"] }
    })

    const { browser, actions, values, to = contacts[channel] } = await flow({ app, channel })
    deliveries.length = 0

    for (const [i, action] of actions.entries()) {
      // Sending it again takes no values, unless it is the same action.
      const sent = i === 0 || action === actions[0] ? values : undefined
      await expectOk(browser.run(action, sent as any))
      advanceTime(minute)
    }

    expect(deliveries).toEqual(
      actions.map(() => ({
        channel,
        to,
        purpose,
        code: expect.stringMatching(/^[0-9A-Z]+$/),
        request: expect.any(Request)
      }))
    )

    const [first, second] = deliveries
    expect(first!.request).not.toBe(second!.request)
    expect(first!.code).not.toBe(second!.code)
  }
)

test("a second step also confirms it's the user with its own purpose", async () => {
  const { app, deliveries } = await createDeliveryApp({
    methods: ["password"],
    phoneNumber: false,
    twoFactor: { methods: ["email_code"], identityVerification: false }
  })

  const browser = app.openBrowser()
  await signUp(app, browser)
  advanceTime(minute)
  await expectOk(browser.run("start_two_factor_registration"))
  await expectOk(browser.run("issue_identity_verification_email_code"))
  expect(deliveries.at(-1)).toMatchObject({ purpose: "identity_verification", to: emailAddress })

  await expectOk(
    browser.run("verify_identity_verification_email_code", { emailCode: deliveries.at(-1)!.code })
  )

  advanceTime(minute)
  await verifyTwoFactorRegistration(app, browser, "email_code")
  expect(deliveries.at(-1)).toMatchObject({ purpose: "two_factor", to: emailAddress })
  advanceTime(minute)
  const visitor = app.openBrowser()
  expect(await visitor.run("sign_in", { emailAddress, password })).toBe("two_factor_required")
  expect(await verifySecondStep(app, visitor, "email_code", "")).toBe("ok")
  expect(deliveries.at(-1)).toMatchObject({ purpose: "two_factor", to: emailAddress })
})

test("calls at the same time each get their own request", async () => {
  const languages = ["en", "de", "fr", "ja"]
  const sent: string[] = []
  const waiting: (() => void)[] = []

  const app = await createTestApp({
    rateLimit: false,
    changeOptions: (options) => ({
      ...options,
      emailAddress: {
        async sendCode({ to, request }) {
          const before = request.headers.get("Accept-Language")

          // None of them continues before all of them are here.
          await new Promise<void>((resolve) => {
            waiting.push(resolve)
            if (waiting.length === languages.length) waiting.forEach((next) => next())
          })

          expect(request.headers.get("Accept-Language")).toBe(before)
          sent.push(`${to} ${before}`)
        }
      }
    })
  })

  await Promise.all(
    languages.map((language) =>
      expectOk(
        app
          .openBrowser({ headers: { "Accept-Language": language } })
          .run("start_signup", { emailAddress: `${language}@example.com` })
      )
    )
  )

  expect(sent.toSorted()).toEqual(
    languages.map((language) => `${language}@example.com ${language}`).toSorted()
  )
})

test("an action waits until the code is delivered", async () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()

  const app = await createTestApp({
    changeOptions: (options) => ({
      ...options,
      emailAddress: {
        async sendCode() {
          started.resolve()
          await promise
        }
      }
    })
  })

  let isDone = false

  const result = app
    .openBrowser()
    .run("start_signup", { emailAddress })
    .then((code) => {
      isDone = true
      return code
    })

  await started.promise
  await new Promise((next) => setTimeout(next, 20))
  expect(isDone).toBe(false)
  resolve()
  expect(await result).toBe("ok")
})

test.each([
  ["emailAddress", "sendSigninEmailCode", "start_email_code_signin", "the email provider is down"],
  ["phoneNumber", "sendSigninPhoneCode", "start_phone_code_signin", "the text provider is down"]
] as const)("a failing %s.sendCode fails the action", async (channel, type, action, message) => {
  const { app } = await createDeliveryApp()
  await signUpWithBoth(app)
  app.failingMessages.add(type)
  const browser = app.openBrowser()
  const values = { [channel]: contacts[channel] } as any
  expect(await browser.run(action, values)).toBe("unexpected_error")

  expect(app.logs.at(-1)).toMatchObject({
    type: "action_internal_error",
    action,
    message: expect.stringContaining(message)
  })

  app.failingMessages.clear()
  advanceTime(minute)
  await expectOk(browser.run(action, values))
})

const notifications = {
  emailAddress: [
    "sendSignedInNotificationEmail",
    "sendEmailAddressUpdatedNotificationEmail",
    "sendEmailAddressRemovedNotificationEmail",
    "sendRecoveryCodesGeneratedNotificationEmail",
    "sendOAuthAccountConnectedNotificationEmail",
    "sendOAuthAccountDisconnectedNotificationEmail"
  ],
  password: ["sendPasswordUpdatedEmail", "sendPasswordRemovedEmail"],
  passkey: [
    "sendPasskeyRegisteredNotificationEmail",
    "sendPasskeyDeletedNotificationEmail",
    "sendPasskeyOnlyUpdatedNotificationEmail",
    "sendAccountRecoveredNotificationEmail"
  ]
}

// The types refuse one in the wrong option, but a variable can still have it.
test("a notification only comes from its own option", async () => {
  const names = Object.values(notifications).flat()
  const calls: string[] = []

  const options = Object.fromEntries(
    Object.keys(notifications).map((optionName) => [
      optionName,
      {
        sendCode: async () => {},
        ...Object.fromEntries(
          names.map((name) => [name, async () => void calls.push(`${optionName}.${name}`)])
        )
      }
    ])
  )

  const { emails } = createSharedServer({
    ...options,
    database: new DocumentDatabase()
  } as unknown as AuthOptions)

  const { sendCode: _, ...sent } = emails as unknown as Record<string, () => Promise<void>>
  expect(Object.keys(sent).toSorted()).toEqual(names.toSorted())

  for (const [optionName, optionNames] of Object.entries(notifications)) {
    for (const name of optionNames) {
      await sent[name]!()
      expect(calls.splice(0)).toEqual([`${optionName}.${name}`])
    }
  }
})

test("sendCode can use the other fields of its option", async () => {
  const sent: string[] = []

  const contact = {
    from: "Example",
    async sendCode({ to, code }: { to: string; code: string }) {
      sent.push(`${this.from} ${to} ${code}`)
    }
  }

  const { emails, phoneMessages } = createSharedServer({
    database: new DocumentDatabase(),
    emailAddress: contact,
    phoneNumber: contact,
    signinCode: true
  })

  const request = new Request("https://example.com")
  await emails.sendCode({ to: emailAddress, code: "1", purpose: "signin", request })
  await phoneMessages.sendCode({ to: phoneNumber, code: "2", purpose: "signin", request })
  expect(sent).toEqual([`Example ${emailAddress} 1`, `Example ${phoneNumber} 2`])
})

describe("which codes are on", () => {
  // Whether each action that sends a code to this contact exists.
  async function getActions(options: TestAppOptions) {
    const { app, deliveries } = await createDeliveryApp(options)
    const allowed: string[] = []

    for (const channel of channels) {
      for (const [name, action, values] of [
        ["signin", `start_${short[channel]}_code_signin`, { [channel]: contacts[channel] }],
        ["reset", "start_password_reset", { [channel]: contacts[channel] }],
        ["identity", `issue_identity_verification_${short[channel]}_code`, {}],
        ["second step", `issue_two_factor_registration_${short[channel]}_code`, {}],
        ["second step", `issue_two_factor_verification_${short[channel]}_code`, {}]
      ] as const) {
        const isAllowed = await app
          .openBrowser()
          .run(action, values as any)
          .then(
            () => true,
            () => false
          )

        if (isAllowed) allowed.push(`${channel} ${name}`)
      }
    }

    expect(deliveries).toEqual([])
    return [...new Set(allowed)]
  }

  const onlyPasswords: TestAppOptions = { methods: ["password"] }

  test.each<[string, TestAppOptions, string[]]>([
    [
      "every contact for both, without a choice",
      { methods: ["password", "signinCode"] },
      [
        "emailAddress signin",
        "emailAddress reset",
        "emailAddress identity",
        "phoneNumber signin",
        "phoneNumber reset",
        "phoneNumber identity"
      ]
    ],
    ["resets only", onlyPasswords, ["emailAddress reset", "phoneNumber reset"]],
    [
      "one contact when it is chosen",
      { ...onlyPasswords, passwordReset: { emailAddress: true } },
      ["emailAddress reset"]
    ],
    [
      "one contact when the other is false",
      { ...onlyPasswords, passwordReset: { emailAddress: false, phoneNumber: true } },
      ["phoneNumber reset"]
    ],
    ["none when resets are false", { ...onlyPasswords, passwordReset: false }, []],
    [
      "none when resets are off, whatever they choose",
      { ...onlyPasswords, passwordReset: { enabled: false, emailAddress: true } },
      []
    ],
    [
      "resets by email and a second step by text",
      {
        ...onlyPasswords,
        passwordReset: { emailAddress: true },
        twoFactor: { methods: ["phone_code"], identityVerification: false }
      },
      ["emailAddress reset", "phoneNumber identity", "phoneNumber second step"]
    ],
    [
      "sign-in by text with resets by email",
      {
        methods: ["password", "signinCode"],
        passwordReset: { emailAddress: true },
        signinCode: { phoneNumber: true }
      },
      ["emailAddress reset", "emailAddress identity", "phoneNumber signin", "phoneNumber identity"]
    ]
  ])("%s", async (_, options, expected) => {
    expect(await getActions(options)).toEqual(expected)
  })
})

test("passwords still work while resets are off", async () => {
  const { app } = await createDeliveryApp({ methods: ["password"], passwordReset: false })
  await signUpWithBoth(app)
  const browser = app.openBrowser()
  await expectOk(browser.run("sign_in", { emailAddress, password }))
  await expectOk(app.openBrowser().run("sign_in", { phoneNumber, password }))

  await expectOk(
    browser.run("start_password_update").then(async (result) => {
      await browser.run("cancel_password_update")
      return result
    })
  )

  await expect(browser.run("start_password_reset", { emailAddress })).rejects.toThrow("400")
})

test("turning passwords off also turns off resets that say they are on", () => {
  const server = createSharedServer({
    database: new DocumentDatabase(),
    emailAddress: { sendCode: async () => {} },
    signinCode: true,
    password: { enabled: false, reset: { enabled: true } }
  })

  expect(server.passwordResetEmailCode).toBe(false)
  expect(server.signinEmailCode).toBe(true)
})

test.each<[string, TestAppOptions, string]>([
  ["a password that can be reset", { methods: ["password", "oauth"] }, "ok"],
  [
    "no password while resets are off",
    { methods: ["password", "oauth"], passwordReset: false },
    "last_signin_method"
  ],
  [
    "a sign-in code when resets are off",
    { methods: ["password", "signinCode", "oauth"], passwordReset: false },
    "ok"
  ]
])("the last account can only be removed with %s", async (_, options, expected) => {
  const app = await createTestApp(options)
  const browser = app.openBrowser()
  expect(await signInWithOAuth(app, browser, { emailAddress })).toBe("ok")
  const [account] = await app.auth.getUserOAuthAccounts(await getUserId(app, browser))

  expect(
    await browser.run("start_oauth_account_disconnection", { oauthAccountId: account!.id })
  ).toBe(expected)
})

describe("createAuth without types", () => {
  const send = vi.fn(async () => {})
  const email = { sendCode: send }

  const create = (options: object) =>
    createAuth({ database: new DocumentDatabase(), ...options } as unknown as AuthOptions)

  test.each<[string, object, string]>([
    [
      "a contact without a function",
      { emailAddress: {}, password: true },
      "emailAddress needs a sendCode function"
    ],
    [
      "true for a contact",
      { emailAddress: email, phoneNumber: true, password: true },
      "phoneNumber needs a sendCode function"
    ],
    [
      "false for a contact",
      { emailAddress: email, phoneNumber: false, password: true },
      "phoneNumber needs a sendCode function"
    ],
    [
      "a contact that the app doesn't have",
      { emailAddress: email, signinCode: { phoneNumber: true } },
      "signinCode.phoneNumber needs phoneNumber"
    ],
    [
      "a contact that the app doesn't have in resets",
      { emailAddress: email, password: { reset: { phoneNumber: true } } },
      "password.reset.phoneNumber needs phoneNumber"
    ],
    [
      "a function where a choice belongs",
      { emailAddress: email, signinCode: { emailAddress: send } },
      "signinCode.emailAddress must be true or false"
    ],
    [
      "sign-in codes that go nowhere",
      { emailAddress: email, signinCode: { emailAddress: false } },
      "signinCode needs emailAddress or phoneNumber set to true. To turn it off, set enabled to false"
    ],
    [
      "resets that go nowhere",
      { emailAddress: email, password: { reset: { enabled: true, phoneNumber: false } } },
      "password.reset needs emailAddress or phoneNumber set to true. To turn it off, set enabled to false"
    ],
    [
      "a string for an option",
      { emailAddress: email, signinCode: "email" },
      "signinCode must be true, false or an object"
    ],
    [
      "true for two-step verification",
      { emailAddress: email, password: { twoFactor: true } },
      "password.twoFactor can't be true or false"
    ],
    [
      "false for two-step verification",
      { emailAddress: email, password: { twoFactor: false } },
      "password.twoFactor can't be true or false"
    ],
    [
      "true for an authenticator app",
      { emailAddress: email, password: { twoFactor: { totp: true } } },
      "password.twoFactor.totp needs an issuer and an encryptionKey"
    ],
    [
      "a function for a second step",
      {
        emailAddress: email,
        password: {
          twoFactor: { emailAddress: send, totp: { issuer: "a", encryptionKey: "a".repeat(32) } }
        }
      },
      "password.twoFactor.emailAddress must be true or false"
    ],
    ["true for jwt", { emailAddress: email, password: true, jwt: true }, "jwt needs a key"],
    [
      "false for a provider",
      { emailAddress: email, password: true, oauth: { acme: false } },
      "oauth.acme must be a provider"
    ],
    [
      "true for every provider",
      { emailAddress: email, password: true, oauth: true },
      "oauth must be an object"
    ],
    ["everything off", { emailAddress: email, password: false, signinCode: false }, "turned on"]
  ])("refuses %s", (_, options, message) => {
    expect(() => create(options)).toThrow(message)
  })

  test("doesn't check the choices of an option that is off", () => {
    create({
      emailAddress: email,
      password: { reset: { enabled: false, phoneNumber: true } },
      signinCode: { enabled: false, phoneNumber: true }
    })
  })

  const totp = { issuer: "a", encryptionKey: "a".repeat(32) }
  const contacts = { emailAddress: email, phoneNumber: email }

  // Without a choice these send codes everywhere, so nothing may be mistaken for no choice.
  const codeOptions: [name: string, configure: (value: unknown) => object][] = [
    ["signinCode", (signinCode) => ({ ...contacts, signinCode })],
    ["password.reset", (reset) => ({ ...contacts, password: { reset } })],
    [
      "password.twoFactor.identityVerification",
      (identityVerification) => ({
        ...contacts,
        password: { twoFactor: { totp, identityVerification } }
      })
    ]
  ]

  describe.each(codeOptions)("%s", (name, configure) => {
    test.each([
      { email: true },
      { phone: true },
      { emailAddress: true, email: true },
      { email: undefined },
      { enabled: false, email: true },
      { enable: false },
      Object.create({ email: true }) as object
    ])("refuses a misspelled choice in %o", (value) => {
      const [key] = ["email", "phone", "enable"].filter((other) => other in value)

      expect(() => create(configure(value))).toThrow(
        `${name}.${key} isn't an option. ${name} only takes enabled, emailAddress and phoneNumber`
      )
    })

    test.each([[], ["emailAddress"], new Map(), new Date(0), () => ({}), "false", 0, 1])(
      "refuses %o",
      (value) => {
        expect(() => create(configure(value))).toThrow(`${name} must be true, false or an object`)
      }
    )

    test.each(["enabled", "emailAddress", "phoneNumber"])("only takes a boolean for %s", (key) => {
      for (const value of ["false", "true", "", 0, 1, null, {}]) {
        expect(() => create(configure({ [key]: value }))).toThrow(
          `${name}.${key} must be true or false`
        )
      }
    })
  })

  test.each<[string, (enabled: unknown) => object]>([
    ["password", (enabled) => ({ signinCode: true, password: { enabled } })],
    ["passkey", (enabled) => ({ signinCode: true, passkey: { enabled } })],
    ["username", (enabled) => ({ signinCode: true, username: { enabled } })],
    ["jwt", (enabled) => ({ signinCode: true, jwt: { enabled, key: "a".repeat(32) } })],
    [
      "password.twoFactor",
      (enabled) => ({ password: { twoFactor: { enabled, emailAddress: true } } })
    ]
  ])("only takes a boolean for enabled in %s", (name, configure) => {
    for (const enabled of ["false", 0, null]) {
      expect(() => create({ ...contacts, ...configure(enabled) })).toThrow(
        `${name}.enabled must be true or false`
      )
    }

    for (const enabled of [true, false, undefined]) {
      create({ ...contacts, ...configure(enabled) })
    }
  })

  test.each(["password", "passkey", "username"])("refuses a list for %s", (name) => {
    expect(() => create({ ...contacts, signinCode: true, [name]: [] })).toThrow(
      `${name} must be true, false or an object`
    )
  })

  test.each<[unknown, email: boolean, phone: boolean]>([
    [true, true, true],
    [{}, true, true],
    [{ enabled: undefined, emailAddress: undefined }, true, true],
    [{ enabled: true, emailAddress: true, phoneNumber: undefined }, true, false],
    [{ emailAddress: false, phoneNumber: true }, false, true],
    [false, false, false],
    [{ enabled: false }, false, false],
    [{ enabled: false, emailAddress: true }, false, false],
    [undefined, false, false]
  ])("signinCode: %o still works", (signinCode, signinEmailCode, signinPhoneCode) => {
    const server = createSharedServer({
      database: new DocumentDatabase(),
      ...contacts,
      password: true,
      signinCode
    } as unknown as AuthOptions)

    expect(server).toMatchObject({ signinEmailCode, signinPhoneCode })
  })
})
