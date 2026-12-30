import { describe, expect, test, vi } from "vitest"
import {
  allMethodsWithOAuth,
  type Browser,
  createTestApp,
  expectOk,
  type Email,
  oauthURLs,
  openCallback,
  origin,
  password,
  registerPasskey,
  signUp,
  startOAuthSignin,
  type TestApp,
  type TestAppOptions
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import { createPasskey } from "./helpers/passkey"
import { runBefore, singleSteps } from "./helpers/steps"
import { SQLDatabase } from "../src/sql_database"
import { bindActionContext, createServer, createSharedServer } from "../src/server"

const emailAddress = "user@example.com"
const ipAddresses = ["192.0.2.1", "192.0.2.2"] as const

interface Gate {
  // Resolves once a request waits at the gate.
  reached: Promise<void>
  wait(): Promise<never>
  // The request that waits fails.
  fail(): void
}

function createGate(message: string): Gate {
  const reached = Promise.withResolvers<void>()
  const failure = Promise.withResolvers<never>()

  return {
    reached: reached.promise,
    wait() {
      reached.resolve()
      return failure.promise
    },
    fail: () => failure.reject(new Error(message))
  }
}

const createInternalError = (action: string, clientIPAddress: string, message: string) => ({
  type: "action_internal_error",
  timestamp: expect.any(Number),
  requestId: expect.stringMatching(/^[a-z2-9]{32}$/),
  clientIPAddress,
  action,
  message
})

// Both requests are past the point where they were dispatched before either of them fails.
test.each([
  ["the first request fails first", [0, 1]],
  ["the second request fails first", [1, 0]]
] as const)("requests at the same time keep their own logs: %s", async (_, order) => {
  const signin = createGate("the suspensions are down")
  const signup = createGate("the invitations are down")
  let areGatesClosed = false

  const app = await createTestApp({
    allowSignin: () => (areGatesClosed ? signin.wait() : true),
    allowSignup: () => (areGatesClosed ? signup.wait() : true)
  })

  await signUp(app, app.openBrowser(), { emailAddress })
  app.logs.length = 0
  areGatesClosed = true

  const [first, second] = ipAddresses.map((ipAddress) =>
    app.openBrowser({ headers: { "X-Real-IP": ipAddress } })
  )

  const signinResult = first!.sendAction("sign_in", { emailAddress, password })
  await signin.reached
  const signupResult = second!.sendAction("start_signup", { emailAddress: "new@example.com" })
  await signup.reached
  expect(app.logs).toEqual([])

  const requests = [
    { gate: signin, result: signinResult },
    { gate: signup, result: signupResult }
  ]

  const requestIds: string[] = []

  for (const index of order) {
    const { gate, result } = requests[index]!
    gate.fail()
    const { requestId, ...rest } = await result
    expect(rest).toEqual({ ok: false, errorCode: "unexpected_error" })
    requestIds.push(requestId)
  }

  const errors = [
    createInternalError(
      "sign_in",
      ipAddresses[0],
      "failed to check if signin is allowed: Error: the suspensions are down"
    ),
    createInternalError(
      "start_signup",
      ipAddresses[1],
      "failed to check if signup is allowed: Error: the invitations are down"
    )
  ]

  expect(app.logs).toEqual(order.map((index) => errors[index]))
  expect(app.logs.map(({ requestId }) => requestId)).toEqual(requestIds)
  expect(new Set(requestIds).size).toBe(2)
})

test("an action that fails after it validated the session keeps its logs", async () => {
  const app = await createTestApp()
  const browser = app.openBrowser({ headers: { "X-Real-IP": ipAddresses[0] } })
  await signUp(app, browser)
  await expectOk(browser.run("start_session_deletion", { allOtherDevices: true }))
  app.logs.length = 0

  // Another request starts and finishes while this one saves the new session deletion.
  const save = runBefore(
    (step) => "insert" in step && step.insert === "verification",
    async () => {
      const other = app.openBrowser({ headers: { "X-Real-IP": ipAddresses[1] } })
      expect(await other.run("sign_out")).toBe("invalid_session_token")
      throw new Error("the database is down")
    }
  )

  const result = await browser.sendAction("start_session_deletion", { allOtherDevices: true })
  expect(save.hasRun()).toBe(true)
  expect(result).toMatchObject({ ok: false, errorCode: "unexpected_error" })

  expect(app.logs).toEqual([
    {
      ...createInternalError(
        "start_session_deletion",
        ipAddresses[0],
        "failed to create session deletion session: Error: failed to insert into verification table: Error: the database is down"
      ),
      requestId: result.requestId
    }
  ])
})

test("the OAuth callback keeps its logs while an action runs", async () => {
  const signin = createGate("the suspensions are down")
  const signup = createGate("the invitations are down")
  let areGatesClosed = false

  const app = await createTestApp({
    methods: allMethodsWithOAuth,
    allowSignin: () => (areGatesClosed ? signin.wait() : true),
    allowSignup: () => (areGatesClosed ? signup.wait() : true),
    logs: { actionResult: true }
  })

  await signUp(app, app.openBrowser(), { emailAddress })

  const [browser, other] = ipAddresses.map((ipAddress) =>
    app.openBrowser({ headers: { "X-Real-IP": ipAddress } })
  )

  const authorizationURL = await startOAuthSignin(browser!)
  app.logs.length = 0
  areGatesClosed = true
  const callback = browser!.visit(app.provider.authorize(authorizationURL, { emailAddress }))
  await signin.reached
  const action = other!.sendAction("start_signup", { emailAddress: "new@example.com" })
  await signup.reached
  signin.fail()
  const response = await callback

  expect(response.headers.get("Location")).toBe(
    `${origin}${oauthURLs.errorURL}?error=unexpected_error`
  )

  signup.fail()
  const { requestId } = await action
  const [callbackError, callbackResult, actionError, actionResult] = app.logs
  expect(app.logs).toHaveLength(4)

  expect(callbackError).toEqual(
    createInternalError(
      "oauth_callback",
      ipAddresses[0],
      "failed to check if signin is allowed: Error: the suspensions are down"
    )
  )

  // The response is a redirect without a request ID, so the logs have to agree with each other.
  expect(callbackResult).toMatchObject({
    type: "action_error_result",
    action: "oauth_callback",
    requestId: callbackError!.requestId,
    clientIPAddress: ipAddresses[0]
  })

  expect(actionError).toMatchObject({
    type: "action_internal_error",
    action: "start_signup",
    requestId,
    clientIPAddress: ipAddresses[1]
  })

  expect(actionResult).toMatchObject({ type: "action_error_result", requestId })
  expect(callbackError!.requestId).not.toBe(requestId)
})

const allLogs = {
  actionResult: true,
  requestEmail: true,
  requestEvent: true,
  requestPhoneMessage: true
}

// Everything that the app is told about a sign-in, in order.
interface SigninRecorder {
  steps: string[]
  options: TestAppOptions
}

function recordSignins(): SigninRecorder {
  const steps: string[] = []

  return {
    steps,
    options: {
      logs: allLogs,
      onSignin: ({ clientIPAddress }) => {
        steps.push(`onSignin ${clientIPAddress}`)
      }
    }
  }
}

test("sign-ins at the same time keep their own logs, notices and callbacks", async () => {
  const addresses = ["first@example.com", "second@example.com"]
  const waiting = new Map(addresses.map((address) => [address, Promise.withResolvers<void>()]))
  const reached = new Map(addresses.map((address) => [address, Promise.withResolvers<void>()]))
  const { steps, options } = recordSignins()

  const app = await createTestApp({
    ...options,
    changeOptions: ({ emailAddress, ...others }) => ({
      ...others,
      emailAddress: {
        ...emailAddress!,
        async sendSignedInNotificationEmail(address) {
          reached.get(address)!.resolve()
          await waiting.get(address)!.promise
        }
      }
    })
  })

  const browsers: Browser[] = []

  for (const [index, address] of addresses.entries()) {
    await signUp(app, app.openBrowser(), { emailAddress: address })
    const browser = app.openBrowser({ headers: { "X-Real-IP": ipAddresses[index]! } })
    await expectOk(browser.run("start_email_code_signin", { emailAddress: address }))
    browsers.push(browser)
  }

  // Each one is past its own sign-in before either of them continues, in the opposite order.
  app.logs.length = 0

  const codes = app.emails.flatMap(({ type, value }) =>
    type === "sendSigninEmailCode" ? value! : []
  )

  const results = []

  for (const [index, browser] of browsers.entries()) {
    results.push(
      browser.sendAction("verify_email_code_signin_email_code", { emailCode: codes[index]! })
    )

    await reached.get(addresses[index]!)!.promise
  }

  waiting.get(addresses[1]!)!.resolve()
  const second = await results[1]!
  waiting.get(addresses[0]!)!.resolve()
  const first = await results[0]!
  expect([first.ok, second.ok]).toEqual([true, true])
  expect(first.requestId).not.toBe(second.requestId)
  expect(steps).toEqual([`onSignin ${ipAddresses[1]}`, `onSignin ${ipAddresses[0]}`])

  for (const [index, { requestId }] of [first, second].entries()) {
    const shared = {
      timestamp: expect.any(Number),
      requestId,
      clientIPAddress: ipAddresses[index]
    }

    expect(app.logs.filter((log) => log.clientIPAddress === ipAddresses[index])).toEqual([
      {
        ...shared,
        type: "action_event",
        event: "email_code_signin_completed",
        tags: expect.objectContaining({ emailAddress: addresses[index] })
      },
      {
        ...shared,
        type: "request_email",
        emailAddress: addresses[index],
        emailType: "signed_in_notification"
      },
      {
        ...shared,
        type: "action_success_result",
        action: "verify_email_code_signin_email_code"
      }
    ])
  }

  expect(app.logs).toHaveLength(6)
})

test("everything the OAuth callback does has its own request ID", async () => {
  const { steps, options } = recordSignins()
  const app = await createTestApp({ ...options, methods: allMethodsWithOAuth })
  await signUp(app, app.openBrowser(), { emailAddress })
  const browser = app.openBrowser({ headers: { "X-Real-IP": ipAddresses[0] } })
  app.logs.length = 0

  // The first one connects the account, and the second one only signs in.
  for (const [connects, notices] of [
    [true, ["oauth_account_connected_notification", "signed_in_notification"]],
    [false, ["signed_in_notification"]]
  ] as const) {
    const authorizationURL = await startOAuthSignin(browser)
    const started = app.logs.splice(0)
    expect(started.map(({ type }) => type)).toEqual(["action_event", "action_success_result"])
    const url = app.provider.authorize(authorizationURL, { emailAddress })
    expect(await openCallback(browser, url)).toBe("ok")
    const logs = app.logs.splice(0)

    const shared = {
      timestamp: expect.any(Number),
      requestId: logs[0]!.requestId,
      clientIPAddress: ipAddresses[0]
    }

    expect(logs).toEqual([
      {
        ...shared,
        type: "action_event",
        event: connects
          ? "oauth_signin_completed_with_account_connection"
          : "oauth_signin_completed",
        tags: expect.any(Object)
      },
      ...notices.map((emailType) => ({
        ...shared,
        type: "request_email",
        emailAddress,
        emailType
      })),
      { ...shared, type: "action_success_result", action: "oauth_callback" }
    ])

    // Starting was another request.
    expect(started[0]!.requestId).toBe(started[1]!.requestId)
    expect(started[0]!.requestId).not.toBe(logs[0]!.requestId)
    expect(steps.splice(0)).toEqual([`onSignin ${ipAddresses[0]}`])
  }

  app.failingMessages.add("sendSignedInNotificationEmail")
  const authorizationURL = await startOAuthSignin(browser)
  app.logs.length = 0
  const url = app.provider.authorize(authorizationURL, { emailAddress })
  expect(await openCallback(browser, url)).toBe("ok")

  expect(app.logs).toMatchObject([
    { event: "oauth_signin_completed" },
    {
      type: "action_internal_error",
      action: "oauth_callback",
      message: "failed to send signed in email: Error: the email provider is down"
    },
    { type: "action_success_result", action: "oauth_callback" }
  ])

  expect(new Set(app.logs.map(({ requestId }) => requestId)).size).toBe(1)
  expect(steps).toEqual([`onSignin ${ipAddresses[0]}`])
})

interface NoticeCase {
  action: string
  // The most times it can read the database after it saved the new session.
  maxReads: number
  event: string
  start: (app: TestApp, browser: Browser, owner: Browser) => Promise<() => Promise<string>>
}

const passwordNotice: NoticeCase = {
  action: "sign_in",
  maxReads: 0,
  event: "signed_in",
  start: async (_, browser) => () => browser.run("sign_in", { emailAddress, password })
}

const noticeCases: NoticeCase[] = [
  passwordNotice,
  {
    action: "verify_email_code_signin_email_code",
    maxReads: 0,
    event: "email_code_signin_completed",
    async start(app, browser) {
      await expectOk(browser.run("start_email_code_signin", { emailAddress }))
      const emailCode = app.lastCode("sendSigninEmailCode")
      return () => browser.run("verify_email_code_signin_email_code", { emailCode })
    }
  },
  {
    action: "verify_passkey_signin_webauthn_signature",
    // Only this one doesn't know the email address yet.
    maxReads: 1,
    event: "passkey_signin_completed",
    async start(app, browser, owner) {
      const passkey = createPasskey()
      await registerPasskey(app, owner, passkey)
      const { id, challenge } = await app.auth.createPasskeySigninAttempt()
      const values = { passkeySigninAttemptId: id, ...passkey.sign(challenge) }
      return () => browser.run("verify_passkey_signin_webauthn_signature", values)
    }
  }
]

describe("the notice of a sign-in", () => {
  async function signIn(
    { maxReads, start }: NoticeCase,
    options: TestAppOptions = {},
    prepare?: (app: TestApp) => Promise<unknown>
  ) {
    const { steps, options: signinOptions } = recordSignins()
    const app = await createTestApp({ rateLimit: false, ...signinOptions, ...options })
    const owner = app.openBrowser()
    await signUp(app, owner, { emailAddress })
    const browser = app.openBrowser({ headers: { "X-Real-IP": ipAddresses[0] } })
    const finish = await start(app, browser, owner)
    await prepare?.(app)
    app.logs.length = 0
    app.emails.length = 0
    const run = vi.spyOn(singleSteps, "run")
    const transaction = vi.spyOn(SQLDatabase.prototype, "transaction")
    await expectOk(finish())
    const savedAt = transaction.mock.invocationCallOrder.at(-1)!
    const reads = run.mock.invocationCallOrder.filter((order) => order > savedAt)
    expect(reads.length).toBeLessThanOrEqual(maxReads)
    run.mockRestore()
    transaction.mockRestore()
    const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
    expect(session.ipAddress).toBe(ipAddresses[0])
    expect(new Set(app.logs.map(({ requestId }) => requestId)).size).toBe(1)
    return { app, steps }
  }

  test.each(noticeCases)("is logged once $action sent it, before onSignin", async (notice) => {
    const signedInEmail: Email = { type: "sendSignedInNotificationEmail", emailAddress }
    const order: string[] = []

    const { app } = await signIn(notice, {
      onSignin: () => {
        order.push("onSignin")
      },
      changeOptions: ({ emailAddress: options, ...others }) => ({
        ...others,
        emailAddress: {
          ...options!,
          async sendSignedInNotificationEmail(this: unknown, address) {
            expect(this).toHaveProperty("sendCode")
            order.push("started")
            await new Promise((resolve) => setTimeout(resolve, 10))
            await options!.sendSignedInNotificationEmail!(address)
            order.push("sent")
          }
        }
      })
    })

    expect(order).toEqual(["started", "sent", "onSignin"])
    expect(app.emails).toEqual([signedInEmail])

    expect(app.logs).toMatchObject([
      { type: "action_event", event: notice.event },
      { type: "request_email", emailAddress, emailType: "signed_in_notification" },
      { type: "action_success_result", action: notice.action }
    ])
  })

  test("isn't logged without a function that sends it", async () => {
    const { app, steps } = await signIn(passwordNotice, { notices: false })
    expect(app.emails).toEqual([])
    expect(app.logs.map(({ type }) => type)).toEqual(["action_event", "action_success_result"])
    expect(steps).toEqual([`onSignin ${ipAddresses[0]}`])
  })

  test("can fail without stopping the sign-in", async () => {
    const { app, steps } = await signIn(passwordNotice, {}, async ({ failingMessages }) =>
      failingMessages.add("sendSignedInNotificationEmail")
    )

    expect(app.emails).toEqual([])

    expect(app.logs).toMatchObject([
      { type: "action_event", event: "signed_in" },
      {
        type: "action_internal_error",
        action: "sign_in",
        clientIPAddress: ipAddresses[0],
        message: "failed to send signed in email: Error: the email provider is down"
      },
      { type: "action_success_result", action: "sign_in" }
    ])

    expect(steps).toEqual([`onSignin ${ipAddresses[0]}`])
  })
})

test("a user without an email address gets no notice", async () => {
  const { steps, options } = recordSignins()
  const app = await createTestApp({ ...options, phoneNumber: true })
  const owner = app.openBrowser()
  const passkey = createPasskey()
  await signUp(app, owner, { emailAddress })
  await registerPasskey(app, owner, passkey)

  await app.database.query("UPDATE user SET phone_number = '+14155550123', email_address = NULL")

  app.logs.length = 0
  app.emails.length = 0
  const { id, challenge } = await app.auth.createPasskeySigninAttempt()

  await expectOk(
    app.openBrowser().run("verify_passkey_signin_webauthn_signature", {
      passkeySigninAttemptId: id,
      ...passkey.sign(challenge)
    })
  )

  expect(app.emails).toEqual([])
  expect(app.logs.map(({ type }) => type)).toEqual(["action_event", "action_success_result"])
  expect(steps).toEqual(["onSignin "])
})

describe("the IP address in the request", () => {
  const longIPAddress = "192.0.2.1, ".repeat(12).trim()

  test.each([
    ["a missing one", null, "", null, null],
    ["an IPv4 address", " 192.0.2.1 ", "192.0.2.1", "192.0.2.1", "192.0.2.1"],
    [
      "an IPv6 address",
      "2001:0DB8:1:2:3:4:5:6",
      "2001:0DB8:1:2:3:4:5:6",
      "2001:0DB8:1:2:3:4:5:6",
      "2001:db8:1:2::/64"
    ],
    [
      "an IPv4-mapped IPv6 address",
      "::ffff:192.0.2.1",
      "::ffff:192.0.2.1",
      "::ffff:192.0.2.1",
      "192.0.2.1"
    ],
    [
      "one that is too long to save",
      longIPAddress,
      longIPAddress.slice(0, 100),
      null,
      longIPAddress.slice(0, 100)
    ]
  ])(
    "%s is the same for limits, logs and callbacks, even if a header changes",
    async (_, header, loggedIPAddress, savedIPAddress, limitKey) => {
      const keys: string[] = []
      const headerName = "CF-Connecting-IP"
      const { steps, options } = recordSignins()

      const app = await createTestApp({
        ...options,
        methods: allMethodsWithOAuth,
        allowPasskeyOnly: true,
        phoneNumber: true,
        clientIPAddressHeader: headerName,
        rateLimit(key) {
          keys.push(key)
          return true
        },
        allowSignin({ request }) {
          request.headers.set(headerName, "198.51.100.1")
          return true
        }
      })

      await signUp(app, app.openBrowser(), { emailAddress })
      await app.database.query("UPDATE user SET phone_number = '+14155550123'")
      const headers: Record<string, string> = header === null ? {} : { [headerName]: header }
      // Another header is only an ordinary one.
      const browser = app.openBrowser({ headers: { ...headers, "X-Real-IP": "198.51.100.2" } })
      keys.length = 0
      app.logs.length = 0

      const getKeys = (name: string) => (limitKey === null ? [] : [`${name}:${limitKey}`])

      const takeKeys = () => keys.splice(0)
      await expectOk(browser.run("start_passkey_signin"))

      expect(takeKeys()).toEqual(getKeys("passkeySigninClientIPAddressRateLimit"))

      await startOAuthSignin(browser)
      expect(takeKeys()).toEqual(getKeys("oauthSigninClientIPAddressRateLimit"))

      expect(await browser.run("start_account_recovery", { recoveryCode: "x" })).toBe(
        "incorrect_recovery_code"
      )

      expect(takeKeys()).toEqual(getKeys("recoveryCodeClientIPAddressRateLimit"))
      await expectOk(browser.run("start_phone_code_signin", { phoneNumber: "+14155550123" }))

      expect(takeKeys()).toEqual([
        ...getKeys("phoneMessageClientIPAddressRateLimit"),
        "phoneMessageIntervalRateLimit:+14155550123",
        "userPhoneCodeRateLimit:+14155550123"
      ])

      await expectOk(browser.run("sign_in", { emailAddress, password }))
      expect(steps).toEqual([`onSignin ${loggedIPAddress}`])

      expect(new Set(app.logs.map((log) => log.clientIPAddress))).toEqual(
        new Set([loggedIPAddress])
      )

      const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
      expect(session.ipAddress).toBe(savedIPAddress)
    }
  )
})

test("logs an IP address that is too long to save with the session", async () => {
  const clientIPAddress = "192.0.2.1, ".repeat(5).trim()

  const app = await createTestApp({
    onSignin() {
      throw new Error("the queue is down")
    }
  })

  await signUp(app, app.openBrowser(), { emailAddress })
  app.logs.length = 0
  const browser = app.openBrowser({ headers: { "X-Real-IP": clientIPAddress } })
  const result = await browser.sendAction("sign_in", { emailAddress, password })
  expect(result.ok).toBe(true)

  expect(app.logs).toEqual([
    {
      ...createInternalError(
        "sign_in",
        clientIPAddress,
        "failed to call onSignin: Error: the queue is down"
      ),
      requestId: result.requestId
    }
  ])

  const { session } = await app.auth.validateRequestSessionToken(browser.openPage())
  expect(session.ipAddress).toBeNull()
})

test("only the server of one request has its context, and only once", async () => {
  const shared = createSharedServer({
    database: new DocumentDatabase(),
    emailAddress: {
      sendCode: async () => {}
    },
    password: { reset: { emailAddress: true } }
  })

  const server = await createServer(shared, new Request(origin))
  const other = await createServer(shared, new Request(origin))

  const context = {
    requestId: "a",
    clientIPAddress: ipAddresses[0],
    actionName: "sign_in"
  } as const

  bindActionContext(server, context)
  expect(server.actionContext).toEqual(context)
  expect("actionContext" in shared).toBe(false)
  expect("actionContext" in other).toBe(false)
  expect(() => bindActionContext(server, { ...context, actionName: "sign_out" })).toThrow(TypeError)
  expect(server.actionContext).toEqual(context)
})
