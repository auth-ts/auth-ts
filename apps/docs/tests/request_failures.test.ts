import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { AuthRequestError, createAuthClient } from "@auth-ts/auth/client"
import { API, ModuleKind, ModuleResolutionKind, ScriptTarget } from "typescript/sync"
import { afterAll, afterEach, beforeEach, expect, test, vi } from "vitest"

// The pages are called without a browser, so this keeps their only state.
let state: unknown

vi.mock("react", async (original) => ({
  ...(await original<object>()),
  useState: (initial: unknown) => {
    state ??= initial

    return [
      state,
      (value: unknown) => {
        state = typeof value === "function" ? value(state) : value
      }
    ]
  },
  useEffect: (effect: () => void) => effect()
}))

const pendingSignIn = { id: "a", userEmailAddress: "ada@example.com" }
let hasPendingSignIn = true

vi.mock("@tanstack/react-router", () => ({
  redirect: (options: object) => options,
  createFileRoute: () => (options: object) => ({
    ...options,
    useLoaderData: () =>
      hasPendingSignIn
        ? {
            ...pendingSignIn,
            sessionDeletionSessionId: "a",
            operationId: "a",
            projectName: "Project"
          }
        : null
  })
}))

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({ handler: (handle: unknown) => handle })
}))

vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }))

const dir = mkdtempSync(resolve("tests/fixture-"))
const alert = vi.fn()
const location = { href: "", hash: "", pathname: "", reload: vi.fn(), assign: vi.fn() }
const addEventListener = vi.fn<(event: string, listener: () => void) => void>()
const history = { state: { key: "a" }, replaceState: vi.fn() }
const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const deleteProject = vi.fn<() => Promise<void>>()

const auth = {
  validateRequestEmailCodeSigninSessionToken: vi.fn<() => Promise<object>>(),
  getEmailCodeSigninSessionUserEmailAddress: vi.fn<(id: string) => Promise<string>>()
}

const sendEmail = vi.fn<(...message: [string, string, string]) => Promise<void>>()

const unconfirmed =
  "We couldn't confirm that this worked. Reload the page and check before you try again."

const unconfirmedSignIn =
  "We couldn't confirm that this worked. Choose “Check my account” to see if you're signed in before you try again."

const tooMany = "Too many requests. Wait a moment and try again."

function getSamples(page: string): Record<string, string> {
  return Object.fromEntries(
    Array.from(
      readFileSync(`content/docs/${page}.mdx`, "utf8").matchAll(
        /^```tsx? title="(.+)"\n([^]*?)^```$/gm
      ),
      ([, name, source]) => [name, source]
    )
  )
}

function write(name: string, source: string): string {
  const path = resolve(dir, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, source)
  return path
}

const samples: Record<string, string> = {
  ...getSamples("first-sign-in"),
  ...getSamples("sign-in/magic-link"),
  "src/routes/sign-out-device.tsx": getSamples("sessions/sign-out-device")[
    "src/routes/sign-out-device.tsx"
  ],
  "src/routes/delete-project.tsx": getSamples("account/application-actions")[
    "src/routes/delete-project.tsx"
  ]
}

vi.stubGlobal("docsTest", {
  authClient: createAuthClient({ fetch: (url, init) => fetch(url, init) }),
  auth,
  deleteProject,
  sendEmail
})

for (const [name, source] of Object.entries(samples)) write(name, source)
write("src/lib/auth.ts", "export const { auth } = globalThis.docsTest")
write("src/lib/email.ts", "export const { sendEmail } = globalThis.docsTest")
write("src/lib/auth-client.ts", "export const { authClient } = globalThis.docsTest")

write(
  "src/lib/project-deletion.ts",
  "export const { deleteProject } = globalThis.docsTest\nexport const loadProjectDeletion = null"
)

interface Element {
  type: unknown
  props: Record<string, unknown> & { children?: unknown }
}

function findElements(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(findElements)
  if (typeof node !== "object" || node === null || !("props" in node)) return []
  const element = node as Element
  // The forms of the pages are components of their own.
  if (typeof element.type === "function") return findElements(element.type(element.props))
  return [element, ...findElements(element.props.children)]
}

/** Submits the form that the page shows now, or clicks the button with this text. */
async function act(page: string, action: string | Record<string, string>): Promise<void> {
  const { Route } = await import(resolve(dir, `src/routes/${page}.tsx`))
  const elements = findElements(Route.component())
  alert.mockClear()

  if (typeof action === "string") {
    const button = elements.find(
      ({ type, props }) => type === "button" && props.children === action
    )

    ;(button!.props.onClick as () => void)()
  } else {
    const form = elements.find(({ type }) => type === "form")!

    vi.stubGlobal(
      "FormData",
      class {
        get(name: string) {
          if (!(name in action)) throw new Error("The form has no field " + name)
          return action[name]
        }
      }
    )

    ;(form.props.onSubmit as (event: object) => void)({ preventDefault() {}, currentTarget: {} })
  }

  // Every answer here is ready, so nothing is left to do after this.
  await new Promise((done) => setTimeout(done))
}

const succeed = (values = {}) => Response.json({ ok: true, requestId: "a", values })
const fail = (errorCode: string) => Response.json({ ok: false, requestId: "a", errorCode })
const sentActions = () => fetch.mock.calls.map(([, { body }]) => JSON.parse(String(body)).action)

beforeEach(() => {
  vi.stubGlobal("alert", alert)
  vi.stubGlobal("window", { location, history, addEventListener })
  vi.spyOn(console, "error").mockImplementation(() => {})
  state = undefined
  hasPendingSignIn = true

  auth.validateRequestEmailCodeSigninSessionToken.mockResolvedValue({
    emailCodeSigninSession: { id: "a" }
  })

  auth.getEmailCodeSigninSessionUserEmailAddress.mockResolvedValue("ada@example.com")
  location.href = ""
  location.hash = ""
})

afterEach(() => {
  vi.resetAllMocks()
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const steps: [name: string, page: string, state: unknown, action: Parameters<typeof act>[1]][] = [
  ["starting sign-up", "sign-up", undefined, { value: "ada@example.com" }],
  ["finishing sign-up", "sign-up", "a", { value: "1234 5678" }],
  ["starting sign-in", "sign-in", undefined, { value: "ada@example.com" }],
  ["finishing sign-in", "sign-in", "a", { value: "aaaa-aaaa" }],
  ["confirming a sign-in link", "confirm-sign-in", "AAAAAAAA", { code: "AAAAAAAA" }],
  ["cancelling a sign-in link", "confirm-sign-in", "AAAAAAAA", "Cancel sign-in"],
  ["signing out", "account", false, "Sign out"],
  ["signing out a device", "sign-out-device", false, "Sign out"],
  ["cancelling an application action", "delete-project", false, "Cancel"]
]

test.each(steps)(
  "%s shows every failure and stays on the page",
  async (name, page, from, action) => {
    const lost = name === "confirming a sign-in link" ? unconfirmedSignIn : unconfirmed

    const failures: [response: () => Response, message: string][] = [
      [() => fail("rate_limited"), "rate_limited"],
      [() => new Response(null, { status: 429 }), tooMany],
      [() => new Response(null, { status: 502 }), lost],
      [() => new Response("<!doctype html>"), lost],
      [() => Response.json({ message: "wrong route" }), lost],
      [
        () => {
          throw new TypeError("Failed to fetch")
        },
        lost
      ]
    ]

    for (const [respond, message] of failures) {
      state = from
      fetch.mockClear()
      fetch.mockImplementation(async () => respond())
      await act(page, action)
      expect(alert.mock.calls).toEqual([[message]])
      expect(fetch).toHaveBeenCalledOnce()
      expect(state).toBe(from)
      expect(location.href).toBe("")
    }
  }
)

test.each([
  ["sign-up", "signupSessionId", "complete_code_signup"],
  ["sign-in", "emailCodeSigninSessionId", "verify_email_code_signin_email_code"]
])("%s sends back the ID that starting it returned", async (page, idKey, lastAction) => {
  fetch.mockResolvedValueOnce(succeed({ [idKey]: "b" }))
  await act(page, { value: "ada@example.com" })
  expect(state).toBe("b")
  fetch.mockImplementation(async () => succeed())
  await act(page, { value: "AAAA-AAAA" })
  const [, ...others] = fetch.mock.calls.map(([, { body }]) => JSON.parse(String(body)))
  expect(others.at(-1).action).toBe(lastAction)
  for (const { values } of others) expect(values[idKey]).toBe("b")
})

test("sign-up can finish after only the last step failed", async () => {
  state = "a"
  fetch.mockResolvedValueOnce(succeed())
  fetch.mockResolvedValueOnce(new Response(null, { status: 429 }))
  await act("sign-up", { value: "1234-5678" })
  expect(alert.mock.calls).toEqual([[tooMany]])
  expect(location.href).toBe("")

  fetch.mockResolvedValueOnce(fail("email_address_already_verified"))
  fetch.mockResolvedValueOnce(succeed())
  await act("sign-up", { value: "1234-5678" })
  expect(alert).not.toHaveBeenCalled()
  expect(location.href).toBe("/account")

  const attempt = ["verify_signup_email_address_verification_code", "complete_code_signup"]

  expect(sentActions()).toEqual([...attempt, ...attempt])
})

test("a sign-in link only fills in the code, and leaves the address bar", async () => {
  const { Route } = await import(resolve(dir, "src/routes/confirm-sign-in.tsx"))
  location.pathname = "/confirm-sign-in"
  location.hash = "#code=AAAAAAAA"
  Route.component()
  expect(state).toBe("AAAAAAAA")
  expect(history.replaceState.mock.calls).toEqual([[history.state, "", "/confirm-sign-in"]])
  expect(fetch).not.toHaveBeenCalled()

  // React runs effects twice during development.
  location.hash = ""
  Route.component()
  expect(state).toBe("AAAAAAAA")

  fetch.mockResolvedValueOnce(succeed())
  await act("confirm-sign-in", { code: "aaaa-aaaa" })
  expect(location.href).toBe("/account")

  expect(JSON.parse(fetch.mock.lastCall![1].body as string)).toMatchObject({
    action: "verify_email_code_signin_email_code",
    values: { emailCodeSigninSessionId: "a", emailCode: "AAAAAAAA" }
  })
})

test("the page for a sign-in link shows whose sign-in is pending in this browser", async () => {
  const { InvalidEmailCodeSigninSessionTokenError, ItemNotFoundError } =
    await import("@auth-ts/auth")

  const { Route } = await import(resolve(dir, "src/routes/confirm-sign-in.tsx"))
  const validate = auth.validateRequestEmailCodeSigninSessionToken
  expect(await Route.loader()).toEqual(pendingSignIn)
  expect(auth.getEmailCodeSigninSessionUserEmailAddress).toHaveBeenCalledWith("a")

  auth.getEmailCodeSigninSessionUserEmailAddress.mockRejectedValueOnce(new ItemNotFoundError())
  expect(await Route.loader()).toBeNull()
  validate.mockRejectedValueOnce(new InvalidEmailCodeSigninSessionTokenError())
  expect(await Route.loader()).toBeNull()
  validate.mockRejectedValueOnce(new Error("the database is down"))
  await expect(Route.loader()).rejects.toThrow("the database is down")

  // Without one, there's no form, but the code still leaves the address bar.
  hasPendingSignIn = false
  state = ""
  location.hash = "#code=AAAAAAAA"
  const elements = findElements(Route.component())
  expect(history.replaceState).toHaveBeenCalledOnce()
  expect(elements.some(({ type }) => type === "form")).toBe(false)
  expect(JSON.stringify(elements)).toContain("no pending sign-in")
})

test("cancelling a sign-in link goes back to sign-in", async () => {
  state = "AAAAAAAA"
  fetch.mockResolvedValueOnce(succeed())
  await act("confirm-sign-in", "Cancel sign-in")
  expect(alert).not.toHaveBeenCalled()
  expect(sentActions()).toEqual(["cancel_email_code_signin"])
  expect(location.href).toBe("/sign-in")
})

test.each(["Cancel sign-in", { code: "AAAAAAAA" }])(
  "a sign-in link shows the page again if another tab replaced or ended the sign-in: %j",
  async (action) => {
    for (const errorCode of ["conflict", "invalid_email_code_signin_session_token"]) {
      state = "AAAAAAAA"
      location.reload.mockClear()
      fetch.mockClear()
      fetch.mockResolvedValueOnce(fail(errorCode))
      await act("confirm-sign-in", action)
      expect(alert.mock.calls).toEqual([[expect.stringContaining("has changed")]])
      expect(location.reload).toHaveBeenCalledOnce()
      expect(location.href).toBe("")

      // The server compares the ID, so nothing has to be loaded first.
      expect(auth.validateRequestEmailCodeSigninSessionToken).not.toHaveBeenCalled()
      const [[, init]] = fetch.mock.calls
      expect(fetch).toHaveBeenCalledOnce()
      expect(JSON.parse(String(init.body)).values.emailCodeSigninSessionId).toBe("a")
    }
  }
)

test("another link in the same tab hides the form and loads the page again", async () => {
  const { Route } = await import(resolve(dir, "src/routes/confirm-sign-in.tsx"))
  const getForms = () => findElements(Route.component()).filter(({ type }) => type === "form")
  state = "AAAAAAAA"
  expect(getForms()).toHaveLength(1)
  const [event, changeHash] = addEventListener.mock.lastCall!
  expect(event).toBe("hashchange")

  location.hash = "#top"
  changeHash()
  expect(location.reload).not.toHaveBeenCalled()

  // The new code stays in the address, so that the page can read it again.
  location.hash = "#code=BBBBBBBB"
  changeHash()
  expect(state).toBe(null)
  expect(location.reload).toHaveBeenCalledOnce()
  expect(history.replaceState).not.toHaveBeenCalled()

  // Nothing of the old sign-in is shown while that takes a while, or if it fails.
  location.hash = ""
  expect(getForms()).toHaveLength(0)
})

test("the sign-in email has a link with the code, and the code itself", async () => {
  vi.stubEnv("APP_ORIGIN", "https://app.example.com")
  const { sendSignInEmail } = await import(resolve(dir, "src/lib/sign-in-email.ts"))
  await sendSignInEmail("ada@example.com", "AAAAAAAA")
  const body = sendEmail.mock.lastCall![2]
  expect(body).toContain("\nhttps://app.example.com/confirm-sign-in#code=AAAAAAAA\n")
  expect(body).toContain("enter this code there: AAAAAAAA\n")

  vi.stubEnv("APP_ORIGIN", "http://app.example.com")
  await expect(import(resolve(dir, "src/lib/sign-in-email.ts?http"))).rejects.toThrow("HTTPS")
  vi.unstubAllEnvs()
})

test("signing out leaves the page if the session has already ended", async () => {
  fetch.mockResolvedValueOnce(fail("invalid_session_token"))
  await act("account", "Sign out")
  expect(alert).not.toHaveBeenCalled()
  expect(location.href).toBe("/sign-in")
})

test.each([
  ["sign-out-device", "Sign out", "/account"],
  ["delete-project", "Cancel", "/projects"]
])("%s only leaves the page on success, and loads it again on a conflict", async (...args) => {
  const [page, button, next] = args
  fetch.mockResolvedValueOnce(fail("conflict"))
  await act(page, button)
  expect(location.reload).toHaveBeenCalledOnce()
  expect(location.href).toBe("")

  fetch.mockResolvedValueOnce(succeed())
  await act(page, button)
  expect(location.href).toBe(next)
})

test("a failed deletion doesn't say that nothing was deleted", async () => {
  deleteProject.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  await act("delete-project", "Delete project")
  expect(alert.mock.calls).toEqual([[unconfirmed]])
  expect(location.href).toBe("")
})

test.each(["d1", "neon", "mongodb"])("the %s example shows a failed request", async (name) => {
  const { useAction } = await import(
    `../../../examples/tanstack-start-${name}/src/lib/use-action.ts`
  )

  const error = new TypeError("Failed to fetch")

  for (const [thrown, message] of [
    [new AuthRequestError(429), tooMany],
    [new AuthRequestError(502), expect.stringContaining("check before you try again")],
    [error, expect.stringContaining("check before you try again")]
  ]) {
    state = null
    alert.mockClear()

    await useAction().run("submit", async () => {
      expect(state).toBe("submit")
      throw thrown
    })

    expect(alert.mock.calls).toEqual([[message]])
    expect(state).toBe(null)
  }

  expect(console.error).toHaveBeenLastCalledWith(error)
})

test("the homepage and error reference samples compile and handle a failed request", () => {
  const home = /const clientExample = `([^]*?)`\n/.exec(
    readFileSync("src/routes/index.tsx", "utf8")
  )

  const reference = /^```ts\n([^]*?)^```$/m.exec(
    readFileSync("content/docs/reference/errors.mdx", "utf8")
  )

  const api = new API()

  try {
    const paths = [
      write("samples/home.ts", home![1]),
      write("samples/reference.ts", reference![1]),
      write("samples/run-action.ts", samples["src/lib/run-action.ts"]),
      write("samples/messages.ts", readFileSync("src/lib/messages.ts", "utf8")),
      write(
        "samples/auth-client.ts",
        'import { createAuthClient } from "@auth-ts/auth/client"\nexport const authClient = createAuthClient()'
      )
    ]

    expect(home![1]).toContain("} catch (error) {")
    expect(reference![1]).toContain("error instanceof AuthRequestError && error.status === 429")

    const program = api.createProgram(paths, {
      types: ["node"],
      strict: true,
      skipLibCheck: true,
      target: ScriptTarget.ESNext,
      module: ModuleKind.ESNext,
      moduleResolution: ModuleResolutionKind.Bundler
    })

    expect(program.getSyntacticDiagnostics()).toEqual([])
    expect(program.getSemanticDiagnostics(paths)).toEqual([])
  } finally {
    api.close()
  }
})
