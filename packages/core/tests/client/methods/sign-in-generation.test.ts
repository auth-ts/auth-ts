import { afterEach, expect, it, vi } from "vitest"
import { createAuthClient } from "../../../src/client/core/create-auth-client"
import { fakeAccessToken } from "../helpers/fake-auth-server"

const user = {
  id: "user-1",
  type: "user",
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01"
}

afterEach(() => {
  vi.restoreAllMocks()
})

const actionOf = (init?: RequestInit) =>
  (JSON.parse(String(init?.body)) as { action: string }).action

const answer = (values: unknown) => Response.json({ requestId: "r", values })

it.each([
  ["code", { errorCode: "incorrect_email_code" }],
  ["password", { errorCode: "incorrect_password" }]
] as const)(
  "a refused %s sign-in leaves a request waiting on its token alone",
  async (method, refusal) => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered = () => {}
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const token = fakeAccessToken()
    const mutations: string[] = []
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
      if (actionOf(init) === "get_access_token") {
        entered()
        await gate
        return answer({ token, user })
      }
      if (actionOf(init) === "update_user") {
        mutations.push(new Headers(init?.headers).get("authorization") ?? "")
        return answer(user)
      }
      return Response.json({ requestId: "r", ...refusal }, { status: 400 })
    })
    const client = createAuthClient({ password: true })
    const pending = client.updateUser({ name: "Ada" })
    await started
    await expect(
      method === "code"
        ? client.signInWithCode({ code: "000000" })
        : client.signInWithPassword({
            email: "ada@example.com",
            password: "wrong"
          })
    ).rejects.toMatchObject(refusal)
    release()

    await expect(pending).resolves.toMatchObject({ id: "user-1" })
    expect(mutations).toEqual([`Bearer ${token}`])
  }
)

it("a double-submitted sign-in resolves both calls", async () => {
  const first = fakeAccessToken({ sessionId: "session-1" })
  const second = fakeAccessToken({ sessionId: "session-2" })
  const replies = [first, second]
  const answered: Array<() => void> = []
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    if (actionOf(init) === "get_access_token")
      return answer({ token: second, user })
    if (actionOf(init) !== "sign_in") return answer(null)
    const token = replies.shift()
    await new Promise<void>((resolve) => answered.push(resolve))
    return answer({ token, user })
  })
  const client = createAuthClient({ password: true })
  const input = { email: "ada@example.com", password: "right" }
  const submits = [
    client.signInWithPassword(input),
    client.signInWithPassword(input)
  ]
  await vi.waitFor(() => expect(answered).toHaveLength(2))
  for (const answer of answered) answer()

  const results = await Promise.allSettled(submits)
  expect(results.map(({ status }) => status)).toEqual([
    "fulfilled",
    "fulfilled"
  ])
  expect(await client.getToken()).toBe(second)
})
