// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { UNEXPECTED } from "../src/hooks/use-report-error"
import { Route } from "../src/routes/todos"

const data = vi.hoisted(() => ({
  getUser: vi.fn(),
  listTodos: vi.fn(),
  addTodo: vi.fn(),
  setTodoCompleted: vi.fn(),
  deleteTodo: vi.fn()
}))

vi.mock("../src/lib/data", () => data)

let unmount = () => {}

beforeEach(() => {
  vi.resetAllMocks()
  data.getUser.mockResolvedValue({
    id: "user-1",
    emailAddress: "user@example.test",
    phoneNumber: null
  })
  data.listTodos.mockResolvedValue([])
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
  const button = (label: string) => {
    const found = container.querySelector(`button[aria-label="${label}"]`)
    if (!(found instanceof HTMLButtonElement)) throw new Error("No button")
    return found
  }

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
    checkbox: () => container.querySelector('input[type="checkbox"]'),
    button,
    text: () => container.textContent
  }
}

describe("the todos page", () => {
  it("keeps a failed draft, shows an error and lets the user retry", async () => {
    data.addTodo.mockRejectedValueOnce(new Error("offline"))
    const page = await render()

    page.type("Buy milk")
    page.submit()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    expect(data.addTodo).toHaveBeenCalledWith(
      { data: "Buy milk" },
      expect.anything()
    )
    expect(page.input.value).toBe("Buy milk")

    data.addTodo.mockResolvedValueOnce(undefined)
    page.submit()

    await vi.waitFor(() => expect(page.input.value).toBe(""))
    expect(page.alert()).toBeUndefined()
  })

  it("keeps a newer draft typed while the add is pending", async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>()
    data.addTodo.mockReturnValueOnce(promise)
    const page = await render()

    page.type("Buy milk")
    page.submit()
    await vi.waitFor(() => expect(data.addTodo).toHaveBeenCalledOnce())
    page.type("Walk the dog")
    resolve(undefined)

    await vi.waitFor(() => expect(data.listTodos).toHaveBeenCalledTimes(2))
    expect(page.input.value).toBe("Walk the dog")
    expect(page.alert()).toBeUndefined()
  })

  it("shows an error and refetches when a toggle fails", async () => {
    data.listTodos.mockResolvedValue([
      { id: "todo-1", title: "Buy milk", completed: false }
    ])
    data.setTodoCompleted.mockRejectedValueOnce(new Error("offline"))
    const page = await render()
    const checkbox = await vi.waitFor(() => {
      const found = page.checkbox()
      if (!(found instanceof HTMLInputElement)) throw new Error("No todo yet")
      return found
    })

    checkbox.click()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    await vi.waitFor(() => expect(data.listTodos).toHaveBeenCalledTimes(2))
    expect(data.setTodoCompleted).toHaveBeenCalledWith(
      { data: { id: "todo-1", completed: true } },
      expect.anything()
    )
    expect(page.checkbox()).toHaveProperty("checked", false)
  })

  it("shows an error and refetches when a delete fails", async () => {
    data.listTodos.mockResolvedValue([
      { id: "todo-1", title: "Buy milk", completed: false }
    ])
    data.deleteTodo.mockRejectedValueOnce(new Error("offline"))
    const page = await render()
    const remove = await vi.waitFor(() => page.button("Delete Buy milk"))

    remove.click()

    await vi.waitFor(() => expect(page.alert()).toBe(UNEXPECTED))
    await vi.waitFor(() => expect(data.listTodos).toHaveBeenCalledTimes(2))
    expect(data.deleteTodo).toHaveBeenCalledWith(
      { data: "todo-1" },
      expect.anything()
    )
    expect(page.text()).toContain("Buy milk")
  })
})
