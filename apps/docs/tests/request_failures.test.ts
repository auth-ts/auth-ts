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
        state = value
      }
    ]
  }
}))

vi.mock("@tanstack/react-router", () => ({
  redirect: (options: object) => options,
  createFileRoute: () => (options: object) => ({
    ...options,
    useLoaderData: () => ({
      userEmailAddress: "ada@example.com",
      sessionDeletionSessionId: "a",
      operationId: "a",
      projectName: "Project"
    })
  })
}))

vi.mock("@tanstack/react-start", () => ({ createServerFn: () => ({ handler: () => vi.fn() }) }))
vi.mock("@tanstack/react-start/server", () => ({ getRequest: vi.fn() }))

const dir = mkdtempSync(resolve("tests/fixture-"))
const alert = vi.fn()
const location = { href: "", reload: vi.fn(), assign: vi.fn() }
const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const deleteProject = vi.fn<() => Promise<void>>()

const unconfirmed =
  "We couldn't confirm that this worked. Reload the page and check before you try again."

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
  "src/routes/sign-out-device.tsx": getSamples("sessions/sign-out-device")[
    "src/routes/sign-out-device.tsx"
  ],
  "src/routes/delete-project.tsx": getSamples("account/application-actions")[
    "src/routes/delete-project.tsx"
  ]
}

vi.stubGlobal("docsTest", {
  authClient: createAuthClient({ fetch: (url, init) => fetch(url, init) }),
  deleteProject
})

for (const [name, source] of Object.entries(samples)) write(name, source)
write("src/lib/auth.ts", "export const auth = {}")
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
          return action[name]
        }
      }
    )

    ;(form.props.onSubmit as (event: object) => void)({ preventDefault() {}, currentTarget: {} })
  }

  // Every answer here is ready, so nothing is left to do after this.
  await new Promise((done) => setTimeout(done))
}

const succeed = () => Response.json({ ok: true, requestId: "a", values: {} })
const fail = (errorCode: string) => Response.json({ ok: false, requestId: "a", errorCode })
const sentActions = () => fetch.mock.calls.map(([, { body }]) => JSON.parse(String(body)).action)

beforeEach(() => {
  vi.stubGlobal("alert", alert)
  vi.stubGlobal("window", { location })
  vi.spyOn(console, "error").mockImplementation(() => {})
  state = undefined
  location.href = ""
})

afterEach(() => {
  vi.resetAllMocks()
})

afterAll(() => rmSync(dir, { recursive: true, force: true }))

const steps: [name: string, page: string, codeSent: boolean, action: Parameters<typeof act>[1]][] =
  [
    ["starting sign-up", "sign-up", false, { email: "ada@example.com" }],
    ["finishing sign-up", "sign-up", true, { code: "AAAA-AAAA" }],
    ["starting sign-in", "sign-in", false, { email: "ada@example.com" }],
    ["finishing sign-in", "sign-in", true, { code: "AAAA-AAAA" }],
    ["signing out", "account", false, "Sign out"],
    ["signing out a device", "sign-out-device", false, "Sign out"],
    ["cancelling an application action", "delete-project", false, "Cancel"]
  ]

test.each(steps)("%s shows every failure and stays on the page", async (_, page, sent, action) => {
  const failures: [response: () => Response, message: string][] = [
    [() => fail("rate_limited"), "rate_limited"],
    [() => new Response(null, { status: 429 }), tooMany],
    [() => new Response(null, { status: 502 }), unconfirmed],
    [() => new Response("<!doctype html>"), unconfirmed],
    [
      () => {
        throw new TypeError("Failed to fetch")
      },
      unconfirmed
    ]
  ]

  for (const [respond, message] of failures) {
    state = sent
    fetch.mockClear()
    fetch.mockImplementation(async () => respond())
    await act(page, action)
    expect(alert.mock.calls).toEqual([[message]])
    expect(fetch).toHaveBeenCalledOnce()
    expect(state).toBe(sent)
    expect(location.href).toBe("")
  }
})

test("sign-up can finish after only the last step failed", async () => {
  state = true
  fetch.mockResolvedValueOnce(succeed())
  fetch.mockResolvedValueOnce(new Response(null, { status: 429 }))
  await act("sign-up", { code: "AAAA-AAAA" })
  expect(alert.mock.calls).toEqual([[tooMany]])
  expect(location.href).toBe("")

  fetch.mockResolvedValueOnce(fail("email_address_already_verified"))
  fetch.mockResolvedValueOnce(succeed())
  await act("sign-up", { code: "AAAA-AAAA" })
  expect(alert).not.toHaveBeenCalled()
  expect(location.href).toBe("/account")

  const attempt = [
    "verify_signup_email_address_verification_code",
    "complete_signup_without_passkey_registration"
  ]

  expect(sentActions()).toEqual([...attempt, ...attempt])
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
