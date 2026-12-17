import { describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  hintOf,
  isHint,
  REFRESH_COOKIE,
  readSetCookies,
  refreshCookie,
  refreshCookieUser,
  request
} from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow, selectRows } from "../helpers/rows"

type TestContext = Awaited<ReturnType<typeof createTestServer>>
type Cookies = Record<string, string>

/** The user a refresh cookie belongs to, which its name carries. */
const usersInCookies = (cookies: Cookies) =>
  Object.keys(cookies)
    .filter((name) => name.startsWith(`${REFRESH_COOKIE}.`))
    .map(refreshCookieUser)

/** One user's refresh cookies out of a jar. */
const cookiesOf = (cookies: Cookies, userId: string) =>
  Object.fromEntries(
    Object.entries(cookies).filter(
      ([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`) &&
        refreshCookieUser(name) === userId
    )
  )

/**
 * The access token this browser's cookies buy right now.
 *
 * Every authenticated call goes through one, so switching users means the next
 * call carries the token the new hint minted — which is the sequence a client
 * runs.
 */
async function tokenFor(context: TestContext, cookies: Cookies) {
  const response = await context.auth.handler(
    request("POST", "/api/auth/token", { cookies })
  )
  const body = (await response.json()) as { token?: string } | null

  return required(body?.token, "token")
}

/** Applies a response's `Set-Cookie` to a browser's jar, dropping cleared ones. */
function applyCookies(cookies: Cookies, response: { headers: Headers }) {
  const next = { ...cookies }
  for (const [name, cookie] of readSetCookies(response)) {
    if (cookie.attributes.includes("Max-Age=0")) delete next[name]
    else next[name] = cookie.value
  }

  return next
}

/** Signs an address in, carrying whatever cookies the browser already holds. */
async function signIn(
  context: TestContext,
  emailAddress: string,
  cookies: Cookies = {}
) {
  await context.auth.handler(
    request("POST", "/api/auth/sign-in/send-code", {
      body: { emailAddress },
      cookies
    })
  )
  const response = await context.auth.handler(
    request("POST", "/api/auth/sign-in/code", {
      body: { code: required(context.sentCodes.at(-1), "code").code },
      cookies
    })
  )
  const { user } = (await response.clone().json()) as { user: { id: string } }

  return { response, user, cookies: applyCookies(cookies, response) }
}

describe("multiUser disabled", () => {
  it("404s both user endpoints and replaces the session on a second sign-in", async () => {
    const context = await createTestServer()
    const first = await signIn(context, "ada@example.com")
    const second = await signIn(context, "grace@example.com", first.cookies)

    const listed = await context.auth.handler(
      request("GET", "/api/auth/users", {
        cookies: second.cookies,
        token: await tokenFor(context, second.cookies)
      })
    )
    expect(listed.status).toBe(404)

    const switched = await context.auth.handler(
      request("POST", "/api/auth/users/switch", {
        body: { userId: first.user.id },
        cookies: second.cookies,
        token: await tokenFor(context, second.cookies)
      })
    )
    expect(switched.status).toBe(404)

    // The displaced session is deleted rather than left live somewhere nobody
    // can revoke it, and its cookie goes with it.
    expect(
      await selectRows(context.db, "sessions", {
        userId: { eq: first.user.id }
      })
    ).toHaveLength(0)
    expect(usersInCookies(second.cookies)).toEqual([second.user.id])
  })
})

describe("multiUser enabled", () => {
  const server = () => createTestServer({ multiUser: true })

  it("gives each user its own cookie and keeps both sessions live", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    expect(usersInCookies(grace.cookies).sort()).toEqual(
      [ada.user.id, grace.user.id].sort()
    )
    expect(await selectRows(context.db, "sessions")).toHaveLength(2)
  })

  it("lists every signed in user", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      request("GET", "/api/auth/users", {
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )
    const users = (await response.json()) as { id: string }[]

    expect(users.map(({ id }) => id).sort()).toEqual(
      [ada.user.id, grace.user.id].sort()
    )
  })

  it("holds more than five accounts at once", async () => {
    const context = await server()
    let cookies: Cookies = {}
    const ids: string[] = []
    for (let at = 0; at < 7; at++) {
      const signedIn = await signIn(context, `user${at}@example.com`, cookies)
      cookies = signedIn.cookies
      ids.push(signedIn.user.id)
    }

    expect(usersInCookies(cookies).sort()).toEqual([...ids].sort())
    expect(await selectRows(context.db, "sessions")).toHaveLength(7)
  })

  it("switches to another signed in user and mints a token for them", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      request("POST", "/api/auth/users/switch", {
        body: { userId: ada.user.id },
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )
    expect(response.status).toBe(200)

    const body = (await response.clone().json()) as { user: { id: string } }
    expect(body.user.id).toBe(ada.user.id)

    const [adas] = Object.entries(cookiesOf(grace.cookies, ada.user.id))
    const older = required(hintOf(grace.cookies), "hint")
    const written = [...readSetCookies(response)]
    expect(written.map(([name, { value }]) => [name, value])).toEqual([
      adas,
      [older.name, ""],
      [written.at(-1)?.[0], `user.${ada.user.id}`]
    ])
    expect(
      Number(written.at(-1)?.[0].replace("auth-ts.hint.", ""))
    ).toBeGreaterThan(older.stamp)

    // The hint names the new active user, so the next bare `/token` resolves
    // to them without being told which cookie to spend.
    const after = applyCookies(grace.cookies, response)
    expect(hintOf(after)?.userId).toBe(ada.user.id)

    const whoami = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: after })
    )
    expect(((await whoami.json()) as { user: { id: string } }).user.id).toBe(
      ada.user.id
    )
  })

  it("404s a switch to a user this browser is not holding", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const stranger = await signIn(context, "grace@example.com")

    const response = await context.auth.handler(
      request("POST", "/api/auth/users/switch", {
        body: { userId: stranger.user.id },
        cookies: ada.cookies,
        token: await tokenFor(context, ada.cookies)
      })
    )

    expect(response.status).toBe(404)
  })

  it("skips a user whose session was revoked elsewhere", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: ada.user.id } }
    })

    const response = await context.auth.handler(
      request("GET", "/api/auth/users", {
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )
    const users = (await response.json()) as { id: string }[]

    expect(users.map(({ id }) => id)).toEqual([grace.user.id])
  })

  it("401s the account endpoints once the calling session is revoked", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    const token = await tokenFor(context, grace.cookies)

    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: grace.user.id } }
    })

    for (const revoked of [
      request("GET", "/api/auth/users", { cookies: grace.cookies, token }),
      request("POST", "/api/auth/users/switch", {
        body: { userId: ada.user.id },
        cookies: grace.cookies,
        token
      }),
      request("POST", "/api/auth/user", {
        body: { name: "Grace" },
        cookies: grace.cookies,
        token
      })
    ]) {
      const response = await context.auth.handler(revoked)

      expect(response.status).toBe(401)
      expect(((await response.json()) as { code: string }).code).toBe(
        "unauthenticated"
      )
    }
    expect(
      required(
        await selectRow(context.db, "users", { id: { eq: grace.user.id } }),
        "user"
      ).name
    ).not.toBe("Grace")
  })

  it("signs every user out by default, clearing every cookie", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )
    expect(response.status).toBe(204)

    expect(await selectRows(context.db, "sessions")).toHaveLength(0)
    expect(usersInCookies(applyCookies(grace.cookies, response))).toEqual([])
  })

  it("signs out the named user and leaves the others signed in", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { userId: ada.user.id },
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )
    expect(response.status).toBe(204)

    const after = applyCookies(grace.cookies, response)
    expect(usersInCookies(after)).toEqual([grace.user.id])
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(0)
    expect(
      await selectRows(context.db, "sessions", {
        userId: { eq: grace.user.id }
      })
    ).toHaveLength(1)
  })

  it("hands the hint to whoever is left when the active user signs out", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { userId: grace.user.id },
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )

    const after = applyCookies(grace.cookies, response)
    expect(hintOf(after)?.userId).toBe(ada.user.id)
    expect(usersInCookies(after)).toEqual([ada.user.id])
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)

    const whoami = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: after })
    )
    expect(((await whoami.json()) as { user: { id: string } }).user.id).toBe(
      ada.user.id
    )
  })

  it("keeps the hint on the active user when another survivor precedes them", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    const carol = await signIn(context, "carol@example.com", grace.cookies)
    const jar = carol.cookies
    const cookies: Cookies = {
      ...cookiesOf(jar, grace.user.id),
      ...cookiesOf(jar, ada.user.id),
      ...cookiesOf(jar, carol.user.id),
      "auth-ts.hint.5": `user.${ada.user.id}`
    }

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { userId: carol.user.id },
        cookies,
        token: await tokenFor(context, cookies)
      })
    )

    expect(response.status).toBe(204)
    expect([...readSetCookies(response).keys()].filter(isHint)).toEqual([])
    const after = applyCookies(cookies, response)
    expect(usersInCookies(after).sort()).toEqual(
      [ada.user.id, grace.user.id].sort()
    )
    const whoami = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: after })
    )
    expect(((await whoami.json()) as { user: { id: string } }).user.id).toBe(
      ada.user.id
    )
  })

  it("reaches every signed in user's other devices under scope: global", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    // Each of them signed in somewhere else too.
    await signIn(context, "ada@example.com")
    await signIn(context, "grace@example.com")
    expect(await selectRows(context.db, "sessions")).toHaveLength(4)

    await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { scope: "global" },
        cookies: grace.cookies,
        token: await tokenFor(context, grace.cookies)
      })
    )

    expect(await selectRows(context.db, "sessions")).toHaveLength(0)
  })

  it("404s a sign-out naming a user who is not signed in here", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const stranger = await signIn(context, "grace@example.com")

    const response = await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { userId: stranger.user.id },
        cookies: ada.cookies,
        token: await tokenFor(context, ada.cookies)
      })
    )

    expect(response.status).toBe(404)
  })
})

describe("guest conversion under multiUser", () => {
  it("replaces the guest session instead of leaving it beside the new one", async () => {
    const context = await createTestServer({ multiUser: true, guest: true })
    const guestResponse = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const guest = (await guestResponse.clone().json()) as {
      user: { id: string }
    }
    const guestCookies = applyCookies({}, guestResponse)

    const converted = await signIn(context, "ada@example.com", guestCookies)

    // One cookie, one session: the guest was upgraded in place, so it keeps its
    // id and gains the address — no second entry appears in the switcher.
    expect(converted.user.id).toBe(guest.user.id)
    expect(usersInCookies(converted.cookies)).toEqual([converted.user.id])
    expect(await selectRows(context.db, "sessions")).toHaveLength(1)
    expect(
      required(
        await selectRow(context.db, "users", { id: { eq: guest.user.id } }),
        "converted user"
      ).type
    ).toBe("user")
  })
})

describe("a refresh cookie carrying somebody else's name", () => {
  /** The attacker's own refresh token, relabelled as the victim's. */
  const relabelled = (cookies: Cookies, victimId: string) => {
    const own = required(
      Object.entries(cookies).find(([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`)
      )?.[1],
      "attacker refresh cookie"
    )

    return { [refreshCookie(victimId, own)]: own }
  }

  it("cannot switch onto the named user, nor mint a token for them", async () => {
    const context = await createTestServer({ multiUser: true })
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    const response = await context.auth.handler(
      request("POST", "/api/auth/users/switch", {
        body: { userId: victim.user.id },
        cookies: relabelled(attacker.cookies, victim.user.id),
        token: await tokenFor(context, attacker.cookies)
      })
    )

    expect(response.status).toBe(404)
  })

  it("mints nothing under the stolen name, not even for the attacker", async () => {
    const context = await createTestServer({ multiUser: true })
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: relabelled(attacker.cookies, victim.user.id)
      })
    )

    expect(await response.json()).toBeNull()
    expect(response.headers.getSetCookie()).toEqual([])
  })

  it("cannot read the named user's row from the switcher", async () => {
    const context = await createTestServer({ multiUser: true })
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    const response = await context.auth.handler(
      request("GET", "/api/auth/users", {
        cookies: relabelled(attacker.cookies, victim.user.id),
        token: await tokenFor(context, attacker.cookies)
      })
    )
    const users = (await response.json()) as { id: string }[]

    expect(users.map(({ id }) => id)).not.toContain(victim.user.id)
  })

  it("cannot revoke the named user's sessions at any scope", async () => {
    for (const scope of ["local", "global"] as const) {
      const context = await createTestServer({ multiUser: true })
      const victim = await signIn(context, "victim@example.com")
      const attacker = await signIn(context, "attacker@example.com")

      await context.auth.handler(
        request("POST", "/api/auth/sign-out", {
          body: { scope, userId: victim.user.id },
          cookies: relabelled(attacker.cookies, victim.user.id),
          token: await tokenFor(context, attacker.cookies)
        })
      )

      expect(
        await selectRows(context.db, "sessions", {
          userId: { eq: victim.user.id }
        })
      ).toHaveLength(1)
    }
  })

  it("cannot revoke a stranger's sessions with a cookie holding nothing", async () => {
    const context = await createTestServer()
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    await context.auth.handler(
      request("POST", "/api/auth/sign-out", {
        body: { scope: "global", userId: victim.user.id },
        cookies: {
          [refreshCookie(victim.user.id, "not-a.token")]: "not-a.token"
        },
        token: await tokenFor(context, attacker.cookies)
      })
    )

    expect(
      await selectRows(context.db, "sessions", {
        userId: { eq: victim.user.id }
      })
    ).toHaveLength(1)
  })
})

describe("retiring a browser's cookies", () => {
  it("answers for a live cookie when the hinted one is dead", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    // Grace is active; her session is revoked from another device.
    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: grace.user.id } }
    })

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: grace.cookies })
    )

    expect(((await response.json()) as { user: { id: string } }).user.id).toBe(
      ada.user.id
    )
    const after = applyCookies(grace.cookies, response)
    expect(usersInCookies(after)).toEqual([ada.user.id])
    expect(hintOf(after)).toEqual(hintOf(grace.cookies))
    expect([...readSetCookies(response).keys()].filter(isHint)).toEqual([])
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)
  })

  it("clears the dead cookies and the hint when none of them resolves", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    await context.db.delete({ table: "sessions", where: {} })

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", { cookies: grace.cookies })
    )

    expect(await response.clone().json()).toBeNull()
    expect(applyCookies(grace.cookies, response)).toEqual({})
    expect(
      [...readSetCookies(response).values()].map(({ value }) => value)
    ).toEqual(["", "", ""])
  })

  it("ignores a live token under a name that is not its user's", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const own = required(
      Object.entries(ada.cookies).find(([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`)
      )?.[1],
      "ada refresh cookie"
    )

    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: { [refreshCookie("someone-else", own)]: own }
      })
    )

    expect(await response.clone().json()).toBeNull()
    expect(response.headers.getSetCookie()).toEqual([])
    expect(await selectRows(context.db, "sessions")).toHaveLength(1)
  })
})

describe("superseding a session", () => {
  it("retires the session a mislabelled cookie actually holds", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const own = required(
      Object.entries(ada.cookies).find(([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`)
      )?.[1],
      "ada refresh cookie"
    )

    // Her own token, relabelled. The row still says Ada, so signing in again
    // retires it rather than leaving it live under a name nobody looks up.
    const again = await signIn(context, "ada@example.com", {
      [refreshCookie("bogus", own)]: own
    })

    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)
    expect(usersInCookies(again.cookies)).toEqual([ada.user.id])
  })

  it("retires a mislabelled cookie's session without multiUser, reading no rows for it", async () => {
    const context = await createTestServer()
    const ada = await signIn(context, "ada@example.com")
    const own = required(
      Object.entries(ada.cookies).find(([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`)
      )?.[1],
      "ada refresh cookie"
    )
    const selects = vi.spyOn(context.db, "select")

    const again = await signIn(context, "ada@example.com", {
      [refreshCookie("bogus", own)]: own
    })

    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)
    expect(usersInCookies(again.cookies)).toEqual([ada.user.id])
    // Without multiUser, superseding reads no session rows.
    expect(
      selects.mock.calls.filter(
        ([input]) =>
          input.table === "sessions" &&
          "id" in input.where &&
          !("updatedAt" in input.where)
      )
    ).toHaveLength(0)
  })
})
