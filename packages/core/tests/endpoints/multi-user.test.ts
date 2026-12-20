import { describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  errorCodeOf,
  REFRESH_COOKIE,
  readSetCookies,
  refreshCookie,
  refreshCookieUser,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow, selectRows } from "../helpers/rows"

type TestContext = Awaited<ReturnType<typeof createTestServer>>
type Cookies = Record<string, string>

const usersInCookies = (cookies: Cookies) =>
  Object.keys(cookies)
    .filter((name) => name.startsWith(`${REFRESH_COOKIE}.`))
    .map(refreshCookieUser)

const cookiesOf = (cookies: Cookies, userId: string) =>
  Object.fromEntries(
    Object.entries(cookies).filter(
      ([name]) =>
        name.startsWith(`${REFRESH_COOKIE}.`) &&
        refreshCookieUser(name) === userId
    )
  )

async function tokenFor(context: TestContext, cookies: Cookies) {
  const response = await context.auth.handler(
    action("get_access_token", {}, { cookies })
  )
  const body = await valuesOf<{ token?: string } | null>(response)

  return required(body?.token, "token")
}

function applyCookies(cookies: Cookies, response: { headers: Headers }) {
  const next = { ...cookies }
  for (const [name, cookie] of readSetCookies(response)) {
    if (cookie.attributes.includes("Max-Age=0")) delete next[name]
    else next[name] = cookie.value
  }

  return next
}

async function signIn(
  context: TestContext,
  email: string,
  cookies: Cookies = {}
) {
  await context.auth.handler(
    action("start_email_code_signin", { email }, { cookies })
  )
  const response = await context.auth.handler(
    action(
      "verify_email_code_signin_email_code",
      { code: required(context.sentCodes.at(-1), "code").code },
      { cookies }
    )
  )
  const { user } = await valuesOf<{ user: { id: string } }>(response.clone())

  return { response, user, cookies: applyCookies(cookies, response) }
}

describe("multiUser disabled", () => {
  it("404s both user endpoints and replaces the session on a second sign-in", async () => {
    const context = await createTestServer()
    const first = await signIn(context, "ada@example.com")
    const second = await signIn(context, "grace@example.com", first.cookies)

    const listed = await context.auth.handler(
      action(
        "get_users",
        {},
        {
          cookies: second.cookies,
          token: await tokenFor(context, second.cookies)
        }
      )
    )
    expect(listed.status).toBe(404)

    const switched = await context.auth.handler(
      action(
        "switch_user",
        { userId: first.user.id },
        {
          cookies: second.cookies,
          token: await tokenFor(context, second.cookies)
        }
      )
    )
    expect(switched.status).toBe(404)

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
      action(
        "get_users",
        {},
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )
    const users = await valuesOf<{ id: string }[]>(response)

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
      action(
        "switch_user",
        { userId: ada.user.id },
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )
    expect(response.status).toBe(200)

    const body = await valuesOf<{ user: { id: string } }>(response.clone())
    expect(body.user.id).toBe(ada.user.id)

    const [adas] = Object.entries(cookiesOf(grace.cookies, ada.user.id))
    const written = [...readSetCookies(response)]
    expect(written.map(([name, { value }]) => [name, value])).toEqual([
      adas,
      [REFRESH_COOKIE, adas?.[1]]
    ])

    const after = applyCookies(grace.cookies, response)

    const whoami = await context.auth.handler(
      action("get_access_token", {}, { cookies: after })
    )
    expect((await valuesOf<{ user: { id: string } }>(whoami)).user.id).toBe(
      ada.user.id
    )
  })

  it("404s a switch to a user this browser is not holding", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const stranger = await signIn(context, "grace@example.com")

    const response = await context.auth.handler(
      action(
        "switch_user",
        { userId: stranger.user.id },
        { cookies: ada.cookies, token: await tokenFor(context, ada.cookies) }
      )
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
      action(
        "get_users",
        {},
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )
    const users = await valuesOf<{ id: string }[]>(response)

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
      action("get_users", {}, { cookies: grace.cookies, token }),
      action(
        "switch_user",
        { userId: ada.user.id },
        { cookies: grace.cookies, token }
      ),
      action(
        "update_user",
        { name: "Grace" },
        { cookies: grace.cookies, token }
      )
    ]) {
      const response = await context.auth.handler(revoked)

      expect(response.status).toBe(401)
      expect(await errorCodeOf(response)).toBe("invalid_auth_session_token")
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
      action(
        "sign_out",
        {},
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )
    expect(response.status).toBe(200)

    expect(await selectRows(context.db, "sessions")).toHaveLength(0)
    expect(usersInCookies(applyCookies(grace.cookies, response))).toEqual([])
  })

  it("signs out the named user and leaves the others signed in", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      action(
        "sign_out",
        { userId: ada.user.id },
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )
    expect(response.status).toBe(200)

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

  it("moves the active cookie to whoever is left when the active user signs out", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    const response = await context.auth.handler(
      action(
        "sign_out",
        { userId: grace.user.id },
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )

    const after = applyCookies(grace.cookies, response)
    expect(after[REFRESH_COOKIE]).toBe(
      Object.values(cookiesOf(after, ada.user.id))[0]
    )
    expect(usersInCookies(after)).toEqual([ada.user.id])
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)

    const whoami = await context.auth.handler(
      action("get_access_token", {}, { cookies: after })
    )
    expect((await valuesOf<{ user: { id: string } }>(whoami)).user.id).toBe(
      ada.user.id
    )
  })

  it("moves the active cookie to the most recently used user left", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const context = await server()
      const ada = await signIn(context, "ada@example.com")
      vi.setSystemTime(Date.now() + 1000)
      const grace = await signIn(context, "grace@example.com", ada.cookies)
      vi.setSystemTime(Date.now() + 1000)
      const carol = await signIn(context, "carol@example.com", grace.cookies)
      vi.setSystemTime(Date.now() + 1000)
      await context.db.update({
        table: "sessions",
        where: { userId: { eq: ada.user.id } },
        values: { updatedAt: new Date() }
      })

      const response = await context.auth.handler(
        action(
          "sign_out",
          { userId: carol.user.id },
          {
            cookies: carol.cookies,
            token: await tokenFor(context, carol.cookies)
          }
        )
      )

      const after = applyCookies(carol.cookies, response)
      expect(after[REFRESH_COOKIE]).toBe(
        Object.values(cookiesOf(after, ada.user.id))[0]
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps the active cookie when another user signs out", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    const carol = await signIn(context, "carol@example.com", grace.cookies)
    const jar = carol.cookies
    const cookies: Cookies = {
      ...cookiesOf(jar, grace.user.id),
      ...cookiesOf(jar, ada.user.id),
      ...cookiesOf(jar, carol.user.id),
      [REFRESH_COOKIE]: required(
        Object.values(cookiesOf(jar, ada.user.id))[0],
        "ada's token"
      )
    }

    const response = await context.auth.handler(
      action(
        "sign_out",
        { userId: carol.user.id },
        { cookies, token: await tokenFor(context, cookies) }
      )
    )

    expect(response.status).toBe(200)
    expect([...readSetCookies(response).keys()]).not.toContain(REFRESH_COOKIE)
    const after = applyCookies(cookies, response)
    expect(usersInCookies(after).sort()).toEqual(
      [ada.user.id, grace.user.id].sort()
    )
    const whoami = await context.auth.handler(
      action("get_access_token", {}, { cookies: after })
    )
    expect((await valuesOf<{ user: { id: string } }>(whoami)).user.id).toBe(
      ada.user.id
    )
  })

  it("reaches every signed in user's other devices with sign_out_all_devices", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    await signIn(context, "ada@example.com")
    await signIn(context, "grace@example.com")
    expect(await selectRows(context.db, "sessions")).toHaveLength(4)

    await context.auth.handler(
      action(
        "sign_out_all_devices",
        {},
        {
          cookies: grace.cookies,
          token: await tokenFor(context, grace.cookies)
        }
      )
    )

    expect(await selectRows(context.db, "sessions")).toHaveLength(0)
  })

  it("404s a sign-out naming a user who is not signed in here", async () => {
    const context = await server()
    const ada = await signIn(context, "ada@example.com")
    const stranger = await signIn(context, "grace@example.com")

    const response = await context.auth.handler(
      action(
        "sign_out",
        { userId: stranger.user.id },
        { cookies: ada.cookies, token: await tokenFor(context, ada.cookies) }
      )
    )

    expect(response.status).toBe(404)
  })
})

describe("guest conversion under multiUser", () => {
  it("replaces the guest session instead of leaving it beside the new one", async () => {
    const context = await createTestServer({ multiUser: true, guest: true })
    const guestResponse = await context.auth.handler(action("sign_in_as_guest"))
    const guest = await valuesOf<{ user: { id: string } }>(
      guestResponse.clone()
    )
    const guestCookies = applyCookies({}, guestResponse)

    const converted = await signIn(context, "ada@example.com", guestCookies)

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
      action(
        "switch_user",
        { userId: victim.user.id },
        {
          cookies: relabelled(attacker.cookies, victim.user.id),
          token: await tokenFor(context, attacker.cookies)
        }
      )
    )

    expect(response.status).toBe(404)
  })

  it("mints nothing under the stolen name, not even for the attacker", async () => {
    const context = await createTestServer({ multiUser: true })
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    const response = await context.auth.handler(
      action(
        "get_access_token",
        {},
        { cookies: relabelled(attacker.cookies, victim.user.id) }
      )
    )

    expect(await valuesOf(response)).toBeNull()
    expect(response.headers.getSetCookie()).toEqual([])
  })

  it("cannot read the named user's row from the switcher", async () => {
    const context = await createTestServer({ multiUser: true })
    const victim = await signIn(context, "victim@example.com")
    const attacker = await signIn(context, "attacker@example.com")

    const response = await context.auth.handler(
      action(
        "get_users",
        {},
        {
          cookies: relabelled(attacker.cookies, victim.user.id),
          token: await tokenFor(context, attacker.cookies)
        }
      )
    )
    const users = await valuesOf<{ id: string }[]>(response)

    expect(users.map(({ id }) => id)).not.toContain(victim.user.id)
  })

  it("cannot revoke the named user's sessions at any scope", async () => {
    for (const scope of ["local", "global"] as const) {
      const context = await createTestServer({ multiUser: true })
      const victim = await signIn(context, "victim@example.com")
      const attacker = await signIn(context, "attacker@example.com")

      await context.auth.handler(
        action(
          scope === "global" ? "sign_out_all_devices" : "sign_out",
          { userId: victim.user.id },
          {
            cookies: relabelled(attacker.cookies, victim.user.id),
            token: await tokenFor(context, attacker.cookies)
          }
        )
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
      action(
        "sign_out_all_devices",
        { userId: victim.user.id },
        {
          cookies: {
            [refreshCookie(victim.user.id, "not-a.token")]: "not-a.token"
          },
          token: await tokenFor(context, attacker.cookies)
        }
      )
    )

    expect(
      await selectRows(context.db, "sessions", {
        userId: { eq: victim.user.id }
      })
    ).toHaveLength(1)
  })
})

describe("retiring a browser's cookies", () => {
  it("answers for a live cookie and makes it active when the active one is dead", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)

    await context.db.delete({
      table: "sessions",
      where: { userId: { eq: grace.user.id } }
    })

    const response = await context.auth.handler(
      action("get_access_token", {}, { cookies: grace.cookies })
    )

    expect((await valuesOf<{ user: { id: string } }>(response)).user.id).toBe(
      ada.user.id
    )
    const after = applyCookies(grace.cookies, response)
    expect(usersInCookies(after)).toEqual([ada.user.id])
    expect(after[REFRESH_COOKIE]).toBe(
      Object.values(cookiesOf(after, ada.user.id))[0]
    )
    expect(
      await selectRows(context.db, "sessions", { userId: { eq: ada.user.id } })
    ).toHaveLength(1)
  })

  it("clears the dead cookies and the active cookie when none of them resolves", async () => {
    const context = await createTestServer({ multiUser: true })
    const ada = await signIn(context, "ada@example.com")
    const grace = await signIn(context, "grace@example.com", ada.cookies)
    await context.db.delete({ table: "sessions", where: {} })

    const response = await context.auth.handler(
      action("get_access_token", {}, { cookies: grace.cookies })
    )

    expect(await valuesOf(response.clone())).toBeNull()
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
      action(
        "get_access_token",
        {},
        { cookies: { [refreshCookie("someone-else", own)]: own } }
      )
    )

    expect(await valuesOf(response.clone())).toBeNull()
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
