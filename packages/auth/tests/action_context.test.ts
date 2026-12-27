import { expect, test } from "vitest"
import {
  allMethodsWithOAuth,
  createTestApp,
  expectOk,
  oauthURLs,
  origin,
  password,
  signUp,
  startOAuthSignin
} from "./helpers/app"
import { DocumentDatabase } from "./helpers/document_database"
import { runBefore } from "./helpers/steps"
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
      sendSignupEmailAddressVerificationCodeEmail: async () => {},
      sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: async () => {}
    },
    password: { sendPasswordResetEmailCodeEmail: async () => {} }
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
