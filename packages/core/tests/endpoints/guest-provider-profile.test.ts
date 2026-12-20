import { afterEach, describe, expect, it, vi } from "vitest"
import { beforeWrite } from "../helpers/before-write"
import { createTestServer } from "../helpers/create-test-server"
import {
  mintToken,
  readRefreshCookie,
  readSetCookies,
  refreshCookieFor,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertUser, selectRow } from "../helpers/rows"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OPTIONS = {
  baseURL: "https://app.example.com",
  guest: true,
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

async function guestSignsInWithGitHub(
  emailAddress: string,
  profile: { name?: string; image?: string } = {}
) {
  const server = await createTestServer(OPTIONS)
  const { auth } = server
  const guestResponse = await auth.handler(
    request("POST", "/api/auth/sign-in/guest")
  )
  const refresh = required(readRefreshCookie(guestResponse), "refresh").value
  const guest = ((await guestResponse.json()) as { user: { id: string } }).user
  if (profile.name !== undefined || profile.image !== undefined) {
    const updated = await auth.handler(
      request("POST", "/api/auth/user", {
        token: await mintToken(auth, refresh),
        body: profile
      })
    )
    expect(updated.status).toBe(200)
  }

  const callback = async () => {
    const started = await auth.handler(
      request("POST", "/api/auth/sign-in/provider/github")
    )
    const stateCookie = required(
      readSetCookies(started).get(STATE_COOKIE),
      "state cookie"
    ).value
    stubGitHub({
      id: 4242,
      name: "octocat",
      avatarURL: "https://img.example/octocat.png",
      emails: [{ email: emailAddress, primary: true, verified: true }]
    })
    const response = await auth.handler(
      request(
        "GET",
        `/api/auth/callback/github?code=abc&state=${decodeState(stateCookie).state}`,
        {
          cookies: { [STATE_COOKIE]: stateCookie, ...refreshCookieFor(refresh) }
        }
      )
    )
    expect(response.status).toBe(302)
  }

  return { server, guest, callback }
}

describe("a guest signing in with a provider", () => {
  it("keeps the name and image the guest set when upgraded in place", async () => {
    const { server, guest, callback } = await guestSignsInWithGitHub(
      "ada@example.com",
      { name: "Ada", image: "https://img.example/mine.png" }
    )

    await callback()

    const user = await selectRow(server.db, "users", { id: { eq: guest.id } })
    expect(user).toMatchObject({
      type: "user",
      emailAddress: "ada@example.com",
      name: "Ada",
      image: "https://img.example/mine.png"
    })
  })

  it("fills only the guest's empty fields from the provider", async () => {
    const { server, guest, callback } = await guestSignsInWithGitHub(
      "ada@example.com",
      { name: "Ada" }
    )

    await callback()

    const user = await selectRow(server.db, "users", { id: { eq: guest.id } })
    expect(user).toMatchObject({
      name: "Ada",
      image: "https://img.example/octocat.png"
    })
  })

  it("keeps a name the guest sets while the upgrade runs", async () => {
    const { server, guest, callback } =
      await guestSignsInWithGitHub("ada@example.com")
    let edited = false
    beforeWrite(server.db, async (write) => {
      if (
        !edited &&
        "update" in write &&
        write.update.table === "users" &&
        "name" in write.update.values
      ) {
        edited = true
        await server.db.update({
          table: "users",
          where: { id: { eq: guest.id } },
          values: { name: "Mine" }
        })
      }
    })

    await callback()

    const user = await selectRow(server.db, "users", { id: { eq: guest.id } })
    expect(edited).toBe(true)
    expect(user).toMatchObject({
      type: "user",
      name: "Mine",
      image: "https://img.example/octocat.png"
    })
  })

  it("fills the existing account's empty name and image when merging", async () => {
    const { server, guest, callback } =
      await guestSignsInWithGitHub("owner@example.com")
    const owner = await insertUser(server.db, {
      emailAddress: "owner@example.com"
    })

    await callback()

    expect(
      (await selectRow(server.db, "users", { id: { eq: guest.id } }))
        ?.primaryUserId
    ).toBe(owner.id)
    expect(
      await selectRow(server.db, "users", { id: { eq: owner.id } })
    ).toMatchObject({
      name: "octocat",
      image: "https://img.example/octocat.png"
    })
  })

  it("keeps the existing account's own name and image when merging", async () => {
    const { server, callback } = await guestSignsInWithGitHub(
      "owner@example.com",
      { name: "Guest name" }
    )
    const owner = await insertUser(server.db, {
      emailAddress: "owner@example.com",
      name: "Owner",
      image: "https://img.example/owner.png"
    })

    await callback()

    expect(
      await selectRow(server.db, "users", { id: { eq: owner.id } })
    ).toMatchObject({
      name: "Owner",
      image: "https://img.example/owner.png"
    })
  })
})
