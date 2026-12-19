// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { UNEXPECTED } from "../src/hooks/use-report-error"
import { Route } from "../src/routes/todos"

const api = vi.hoisted(() => ({
  todos: [] as unknown[],
  write: vi.fn<(method: string, body: unknown) => Promise<Response>>()
}))

vi.mock("../src/lib/client", async () => {
  const { NeonPostgrestClient } = await import("@neondatabase/postgrest-js")
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith("/users")) {
      return Response.json({
        id: "user-1",
        emailAddress: "user@example.test",
        phoneNumber: null
      })
    }
    if (!init?.method || init.method === "GET") return Response.json(api.todos)
    return api.write(init.method, init.body && JSON.parse(String(init.body)))
  }

  return {
    client: new NeonPostgrestClient({
      dataApiUrl: "https://data.example.test/rest/v1",
      options: { global: { fetch } }
    })
  }
})

const row = {
  id: "todo-1",
  title: "Buy milk",
  completed: false,
  userId: "user-1",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z"
}

const failure = async () =>
  Response.json({ message: "offline" }, { status: 503 })

const created = async () => {
  api.todos = [row]
  return new Response(null, { status: 201 })
}

let unmount = () => {}

beforeEach(() => {
  vi.resetAllMocks()
  api.todos = []
})

afterEach(() => unmount())

async function render() {
  const Page = Route.options.component
  if (!Page) throw new Error("The todos route has no component")
  const queryClient = new QueryClient()
  const container = document.createElement("div")
  document.body.appendChild(container)
  const root = createRoot(container)
  root.render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>
  )
  unmount = () => {
    root.unmount()
    container.remove()
    queryClient.clear()
  }

  const input = await vi.waitFor(() => {
    const found = container.querySelector("input[placeholder]")
    if (!(found instanceof HTMLInputElement)) throw new Error("No input yet")
    return found
  })

  return {
    input,
    alert: () => container.querySelector('[role="alert"]')?.textContent,
    type(value: string) {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )?.set?.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    },
    submit: () => input.form?.requestSubmit(),
    checkbox: () =>
      vi.waitFor(() => {
        const found = container.querySelector('input[type="checkbox"]')
        if (!(found instanceof HTMLInputElement)) throw new Error("No todo")
        return found
      }),
    button: (label: string) =>
      vi.waitFor(() => {
        const found = container.querySelector(`button[aria-label="${label}"]`)
        if (!(found instanceof HTMLButtonElement)) throw new Error("No button")
        return found
      }),
    text: () => container.textContent
  }
}

describe("the todos page", () => {
  it("keeps a failed draft, shows an error and lets the user retry", async () => {
    api.write.mockImplementationOnce(failure)
    const page = await render()

    page.type("Buy milk")
    page.submit()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    expect(api.write).toHaveBeenCalledWith("POST", [{ title: "Buy milk" }])
    expect(page.input.value).toBe("Buy milk")

    api.write.mockImplementationOnce(created)
    page.submit()

    await vi.waitFor(() => expect(page.input.value).toBe(""))
    expect(page.alert()).toBeUndefined()
    expect(page.text()).toContain("Buy milk")
  })

  it("keeps a newer draft typed while the add is pending", async () => {
    const { promise, resolve } = Promise.withResolvers<Response>()
    api.write.mockReturnValueOnce(promise)
    const page = await render()

    page.type("Buy milk")
    page.submit()
    await vi.waitFor(() => expect(api.write).toHaveBeenCalledOnce())
    page.type("Walk the dog")
    resolve(await created())

    await vi.waitFor(() => expect(page.text()).toContain("Buy milk"))
    expect(page.input.value).toBe("Walk the dog")
    expect(page.alert()).toBeUndefined()
  })

  it("shows an error and keeps the row when a toggle fails", async () => {
    api.todos = [row]
    api.write.mockImplementationOnce(failure)
    const page = await render()

    ;(await page.checkbox()).click()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    expect(api.write).toHaveBeenCalledWith(
      "PATCH",
      expect.objectContaining({ completed: true })
    )
    expect(await page.checkbox()).toHaveProperty("checked", false)
  })

  it("shows an error and keeps the row when a delete fails", async () => {
    api.todos = [row]
    api.write.mockImplementationOnce(failure)
    const page = await render()

    ;(await page.button("Delete Buy milk")).click()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    expect(api.write).toHaveBeenCalledWith("DELETE", undefined)
    expect(page.text()).toContain("Buy milk")
  })
})
