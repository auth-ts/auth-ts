import { beforeAll, expect, it, vi } from "vitest"
import { openBrowser } from "./browser"
import { requests, withServerFunctions } from "./start"

vi.mock("@tanstack/react-start", async (importOriginal) =>
  withServerFunctions(await importOriginal())
)

let browser: Awaited<ReturnType<typeof openBrowser>>
let data: typeof import("../src/lib/data")

beforeAll(async () => {
  browser = await openBrowser()
  data = await import("../src/lib/data")
  await browser.signUp("ada@example.test")
})

it("keeps the access token out of a read's URL", async () => {
  const token = String(await browser.authClient.getToken())

  await data.listTodos()

  const request = requests.at(-1)
  expect(request?.method).toBe("GET")
  expect(decodeURIComponent(request?.url ?? "")).not.toContain(token)
  expect(request?.headers.get("authorization")).toBe(`Bearer ${token}`)
})
