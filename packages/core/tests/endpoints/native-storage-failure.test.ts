import { afterEach, describe, expect, it, vi } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import { decodeToken } from "../../src/client/lib/decode-token"
import {
  createSessionStore,
  type SessionStorage
} from "../../src/client/lib/session-storage"
import { createTestServer } from "../helpers/create-test-server"
import { sessionIdOf } from "../helpers/request"
import { required } from "../helpers/required"

const origin = "https://app.example.com"
const EMAIL = "ada@example.com"
const PASSWORD = "correct horse battery"
const NEW_PASSWORD = "staple battery horse"

afterEach(() => {
  vi.restoreAllMocks()
})

function memoryStorage() {
  const items = new Map<string, string>()
  let fault: "before" | "after" | "read" | undefined
  let failRead = false
  const failure = new Error("Storage is unavailable")
  const storage: SessionStorage = {
    getItem: async (key) => {
      if (failRead) {
        failRead = false
        throw failure
      }
      return items.get(key) ?? null
    },
    setItem: async (key, value) => {
      const now = fault
      fault = undefined
      if (now === "before") throw failure
      items.set(key, value)
      if (now === "after") throw failure
      if (now === "read") failRead = true
    },
    removeItem: async (key) => {
      items.delete(key)
    }
  }

  return {
    storage,
    failure,
    failNextWrite: (when: "before" | "after" | "read") => {
      fault = when
    }
  }
}

async function connect(password: boolean, multiUser = false) {
  const server = await createTestServer({
    multiUser,
    ...(password ? { password: { verifyPasswordStrength: () => true } } : {})
  })
  const paths: string[] = []
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    paths.push(new URL(input as string).pathname.replace("/api/auth", ""))
    return server.auth.handler(new Request(input as string, init))
  })
  const device = memoryStorage()
  const start = (sessionStorage = device.storage) =>
    createAuthClient({ baseURL: origin, password, sessionStorage })
  const store = createSessionStore(device.storage, origin, "/api/auth")
  const lastCode = () => required(server.sentCodes.at(-1), "code").code
  const signInWithCode = async (client: AuthClient, emailAddress = EMAIL) => {
    await client.sendSignInCode({ emailAddress })
    const result = await client.signInWithCode({ code: lastCode() })
    if (!("user" in result)) throw new Error("No sign-in")
    return result
  }
  const userId = () =>
    required(
      server.db.users().find((user) => user.emailAddress === EMAIL),
      "user"
    ).id
  const sessions = () =>
    server.db
      .sessions()
      .filter((session) => session.userId === userId())
      .map((session) => session.id)
  const credential = async () =>
    required((await store.read()).accounts[userId()], "stored credential")

  return {
    server,
    paths,
    device,
    start,
    store,
    lastCode,
    signInWithCode,
    sessions,
    credential
  }
}

type Device = Awaited<ReturnType<typeof connect>>

const flows: Array<{
  name: string
  password: boolean
  prepare: (device: Device, client: AuthClient) => Promise<unknown>
  complete: (device: Device, client: AuthClient) => Promise<unknown>
  signInAgain: (device: Device, client: AuthClient) => Promise<unknown>
}> = [
  {
    name: "a sign-in",
    password: false,
    prepare: async () => {},
    complete: (device, client) => device.signInWithCode(client),
    signInAgain: (device, client) => device.signInWithCode(client)
  },
  {
    name: "a re-authentication of the same user",
    password: false,
    prepare: (device, client) => device.signInWithCode(client),
    complete: (device, client) => device.signInWithCode(client),
    signInAgain: (device, client) => device.signInWithCode(client)
  },
  {
    name: "a password reset",
    password: true,
    prepare: async (device, client) => {
      const setup = device.start(memoryStorage().storage)
      await setup.sendSignInCode({ emailAddress: EMAIL })
      await setup.signInWithCode({ code: device.lastCode() })
      await setup.setSignupPassword({ password: PASSWORD })
      await client.startPasswordReset({ emailAddress: EMAIL })
      await client.verifyPasswordReset({ code: device.lastCode() })
    },
    complete: (_, client) =>
      client.setPasswordResetNewPassword({ newPassword: NEW_PASSWORD }),
    signInAgain: (_, client) =>
      client.signInWithPassword({ emailAddress: EMAIL, password: NEW_PASSWORD })
  },
  {
    name: "a password reset of the signed-in user",
    password: true,
    prepare: async (device, client) => {
      await client.sendSignInCode({ emailAddress: EMAIL })
      await client.signInWithCode({ code: device.lastCode() })
      await client.setSignupPassword({ password: PASSWORD })
      await client.startPasswordReset({ emailAddress: EMAIL })
      await client.verifyPasswordReset({ code: device.lastCode() })
    },
    complete: (_, client) =>
      client.setPasswordResetNewPassword({ newPassword: NEW_PASSWORD }),
    signInAgain: (_, client) =>
      client.signInWithPassword({ emailAddress: EMAIL, password: NEW_PASSWORD })
  }
]

describe.each(flows)("native storage failing during $name", (flow) => {
  it("revokes the new session when storage fails before writing", async () => {
    const device = await connect(flow.password)
    const client = device.start()
    await flow.prepare(device, client)

    device.device.failNextWrite("before")
    await expect(flow.complete(device, client)).rejects.toBe(
      device.device.failure
    )

    const stored = await device.store.read()
    const reachable = [
      ...Object.values(stored.accounts),
      ...stored.replaced.map((held) => held.token)
    ].map(sessionIdOf)
    expect(reachable).toEqual(expect.arrayContaining(device.sessions()))
    expect(device.sessions()).toEqual([])
    expect(await client.getToken()).toBeNull()
    expect(await client.refresh()).toBeNull()
    expect((await device.store.read()).accounts).toEqual({})

    const restarted = device.start()
    expect(await restarted.getToken()).toBeNull()
    await flow.signInAgain(device, restarted)

    expect(device.sessions()).toEqual([sessionIdOf(await device.credential())])
  })

  it("keeps the new session when storage fails after writing", async () => {
    const device = await connect(flow.password)
    const client = device.start()
    await flow.prepare(device, client)

    device.device.failNextWrite("after")
    await flow.complete(device, client)

    const restarted = device.start()
    const token = required(await restarted.getToken(), "token")
    const session = sessionIdOf(await device.credential())
    expect(decodeToken(token)?.claims.sid).toBe(session)
    expect(device.sessions()).toEqual([session])
  })

  it("resolves when cleanup after writing fails", async () => {
    const device = await connect(flow.password)
    const client = device.start()
    await flow.prepare(device, client)

    device.device.failNextWrite("read")
    const result = await flow.complete(device, client)

    const session = sessionIdOf(await device.credential())
    expect(result).toMatchObject({ user: { emailAddress: EMAIL } })
    expect(
      decodeToken(required(await client.getToken(), "token"))?.claims.sid
    ).toBe(session)
    expect(device.sessions()).toEqual([session])

    const restarted = device.start()
    const token = required(await restarted.getToken(), "token")
    expect(decodeToken(token)?.claims.sid).toBe(session)

    await client.signOut()
    expect(await device.store.read()).toEqual({
      accounts: {},
      activated: [],
      multiUser: false,
      replaced: []
    })
  })
})

describe("native storage failing before writing another user's sign-in", () => {
  it("ends the previous user's token when the server replaced it", async () => {
    const device = await connect(false)
    const client = device.start()
    await device.signInWithCode(client)

    device.device.failNextWrite("before")
    await expect(
      device.signInWithCode(client, "grace@example.com")
    ).rejects.toBe(device.device.failure)

    expect(device.server.db.sessions()).toEqual([])
    expect(await client.getToken()).toBeNull()
    expect(await device.store.read()).toEqual({
      accounts: {},
      activated: [],
      multiUser: false,
      replaced: []
    })
  })

  it("keeps another signed-in account under multiUser", async () => {
    const device = await connect(false, true)
    const client = device.start()
    await device.signInWithCode(client)
    const session = sessionIdOf(await device.credential())

    device.device.failNextWrite("before")
    await expect(
      device.signInWithCode(client, "grace@example.com")
    ).rejects.toBe(device.device.failure)

    const token = required(await client.getToken(), "token")
    expect(decodeToken(token)?.claims.sid).toBe(session)
    expect(device.server.db.sessions().map((held) => held.id)).toEqual([
      session
    ])
  })
})

describe("native storage failing before writing a re-authentication", () => {
  it("keeps a newer sign-in that finished meanwhile", async () => {
    const device = await connect(false)
    const client = device.start()
    await device.signInWithCode(client)
    let newer: { token: string } | undefined
    const forward = vi.mocked(globalThis.fetch).getMockImplementation()
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const path = new URL(input as string).pathname
      if (path.endsWith("/sign-out") && !newer)
        newer = await device.signInWithCode(client)
      return required(forward, "fetch")(input, init)
    })

    device.device.failNextWrite("before")
    await expect(device.signInWithCode(client)).rejects.toBe(
      device.device.failure
    )

    const session = sessionIdOf(await device.credential())
    const calls = device.paths.length
    expect(await client.getToken()).toBe(required(newer, "newer").token)
    expect(device.paths.length).toBe(calls)
    expect(device.sessions()).toEqual([session])
  })
})
