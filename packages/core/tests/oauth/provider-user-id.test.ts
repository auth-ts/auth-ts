import { afterEach, describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  readSetCookies,
  request,
  STATE_COOKIE
} from "../helpers/request"
import { required } from "../helpers/required"
import { decodeState } from "../helpers/state-cookie"
import { stubGitHub } from "../helpers/stub-provider-network"

const OAUTH_OPTIONS = {
  baseURL: "https://app.example.com",
  providers: {
    github: { clientId: "client-id", clientSecret: "client-secret" }
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

async function signInWithGitHub(
  auth: Awaited<ReturnType<typeof createTestServer>>["auth"],
  id: number | string | null | undefined,
  email: string
) {
  const start = await auth.handler(
    action("start_provider_signin", { provider: "github" })
  )
  const stateCookie = required(
    readSetCookies(start).get(STATE_COOKIE),
    "state cookie"
  ).value
  const { state } = decodeState(stateCookie)
  stubGitHub({ id, emails: [{ email, primary: true, verified: true }] })

  const response = await auth.handler(
    request("GET", `/api/auth/callback/github?code=abc&state=${state}`, {
      cookies: { [STATE_COOKIE]: stateCookie }
    })
  )
  vi.restoreAllMocks()

  return new URL(
    required(response.headers.get("location"), "location"),
    "https://app.example.com"
  ).searchParams.get("error")
}

describe("github profile id", () => {
  it.each([
    { label: "missing", id: undefined },
    { label: "null", id: null },
    { label: "empty", id: "" }
  ])("refuses a profile whose id is $label", async ({ id }) => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)

    expect(await signInWithGitHub(auth, id, "ada@example.com")).toBe(
      "provider_rejected"
    )
    expect(await signInWithGitHub(auth, id, "grace@example.com")).toBe(
      "provider_rejected"
    )
    expect(db.users()).toHaveLength(0)
    expect(db.rows("identities")).toHaveLength(0)
  })

  it.each([
    { label: "a number", id: 4242, stored: "4242" },
    { label: "a string", id: "4242", stored: "4242" }
  ])("accepts an id that is $label", async ({ id, stored }) => {
    const { auth, db } = await createTestServer(OAUTH_OPTIONS)

    expect(await signInWithGitHub(auth, id, "ada@example.com")).toBeNull()
    expect(db.rows("identities")[0]?.providerUserId).toBe(stored)
  })
})
