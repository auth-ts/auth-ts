import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { REFRESH_COOKIE, readSetCookies, request } from "../helpers/request"
import { required } from "../helpers/required"

type Cookies = Record<string, string>
type TestServer = Awaited<ReturnType<typeof createTestServer>>

function applyCookies(cookies: Cookies, response: Response) {
  const next = { ...cookies }
  for (const [name, { value, attributes }] of readSetCookies(response)) {
    if (attributes.includes("Max-Age=0")) delete next[name]
    else next[name] = value
  }

  return next
}

const refreshNames = (cookies: Cookies) =>
  Object.keys(cookies).filter((name) => name.startsWith(`${REFRESH_COOKIE}.`))

const clearedNames = (response: Response) =>
  [...readSetCookies(response)]
    .filter(([, { attributes }]) => attributes.includes("Max-Age=0"))
    .map(([name]) => name)

async function signIn(
  server: TestServer,
  emailAddress: string,
  cookies: Cookies = {}
) {
  await server.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress },
      cookies
    })
  )
  const response = await server.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(server.sentCodes.at(-1), "code").code },
      cookies
    })
  )

  return { response, cookies: applyCookies(cookies, response) }
}

describe.each([false, true])("multiUser %s", (multiUser) => {
  it("clears a guest's cookie when the guest signs in to an existing account", async () => {
    const server = await createTestServer({ multiUser, guest: true })
    const existing = await signIn(server, "ada@example.com")
    const guestResponse = await server.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guestCookies = applyCookies({}, guestResponse)
    const [guestCookie] = refreshNames(guestCookies)

    const merged = await signIn(server, "ada@example.com", guestCookies)

    expect(merged.response.status).toBe(200)
    expect(clearedNames(merged.response)).toContain(guestCookie)
    expect(refreshNames(merged.cookies)).toHaveLength(1)
    expect(refreshNames(merged.cookies)).not.toContain(guestCookie)
    expect(server.db.sessions()).toHaveLength(2)
    expect(refreshNames(existing.cookies)).toHaveLength(1)
  })
})

describe("a session deleted while its cookie is presented", () => {
  it("clears the cookie of a session whose user row is gone", async () => {
    const server = await createTestServer({ multiUser: true })
    const { cookies } = await signIn(server, "ada@example.com")
    const [name] = refreshNames(cookies)
    await server.db.delete({ table: "users", where: {} })

    const response = await server.auth.handler(
      request("POST", "/api/auth/token", { cookies })
    )

    expect(await response.json()).toBeNull()
    expect(server.db.sessions()).toEqual([])
    expect(clearedNames(response)).toContain(name)
  })
})
