import { describe, expect, it, vi } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  errorCodeOf,
  readRefreshCookie,
  refreshCookieFor,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const options = {
  guest: true,
  user: {
    additionalFields: {
      referralCode: "string",
      seats: "number",
      betaOptIn: "boolean"
    } as const
  }
}

type TestContext = Awaited<ReturnType<typeof createTestServer>>

async function verifyWith(
  context: TestContext,
  email: string,
  additionalFields?: Record<string, unknown>
) {
  await context.auth.handler(action("start_email_code_signin", { email }))

  return context.auth.handler(
    action("verify_email_code_signin_email_code", {
      code: required(context.sentCodes.at(-1), "code").code,
      additionalFields
    })
  )
}

describe("additionalFields on sign-up", () => {
  it("stores declared fields flat on the user when the account is created", async () => {
    const context = await createTestServer(options)

    const response = await verifyWith(context, "ada@example.com", {
      referralCode: "ADA10",
      seats: 3,
      betaOptIn: true
    })
    const body = await valuesOf<{ user: Record<string, unknown> }>(response)

    expect(body.user.referralCode).toBe("ADA10")
    expect(body.user.seats).toBe(3)
    expect(body.user.betaOptIn).toBe(true)
  })

  it("ignores them when the user already exists, which is the mass-assignment guard", async () => {
    const context = await createTestServer(options)
    await verifyWith(context, "ada@example.com", { referralCode: "ADA10" })

    const second = await verifyWith(context, "ada@example.com", {
      referralCode: "STOLEN"
    })
    const body = await valuesOf<{ user: Record<string, unknown> }>(second)

    expect(body.user.referralCode).toBe("ADA10")
  })

  it("rejects an undeclared key", async () => {
    const context = await createTestServer(options)
    const response = await verifyWith(context, "ada@example.com", {
      isAdmin: true
    })

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("rejects the body before the code is consumed, so the corrected retry still works", async () => {
    const context = await createTestServer(options)

    const rejected = await verifyWith(context, "ada@example.com", {
      isAdmin: true
    })
    expect(rejected.status).toBe(400)

    const retried = await context.auth.handler(
      action("verify_email_code_signin_email_code", {
        code: required(context.sentCodes.at(-1), "code").code,
        additionalFields: { referralCode: "ADA10" }
      })
    )
    const body = await valuesOf<{ user: Record<string, unknown> }>(retried)

    expect(retried.status).toBe(200)
    expect(body.user.referralCode).toBe("ADA10")
  })

  it("rejects a declared key of the wrong primitive type", async () => {
    const context = await createTestServer(options)
    const response = await verifyWith(context, "ada@example.com", {
      seats: "three"
    })

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("rejects a number that JSON parses to Infinity", async () => {
    const context = await createTestServer(options)
    const insert = vi.spyOn(context.db, "insert")

    const response = await context.auth.handler(
      new Request(action("sign_in_as_guest"), {
        body: '{"action":"sign_in_as_guest","values":{"additionalFields":{"seats":1e999}}}'
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
    expect(insert).not.toHaveBeenCalled()
  })

  it("accepts them on guest sign-in too", async () => {
    const context = await createTestServer(options)

    const response = await context.auth.handler(
      action("sign_in_as_guest", {
        additionalFields: { referralCode: "GUEST1" }
      })
    )
    const body = await valuesOf<{ user: Record<string, unknown> }>(response)

    expect(body.user.referralCode).toBe("GUEST1")
  })

  it("applies them when a guest is upgraded in place — that is the sign-up", async () => {
    const context = await createTestServer(options)
    const guestResponse = await context.auth.handler(action("sign_in_as_guest"))
    const cookies = {
      ...refreshCookieFor(
        required(readRefreshCookie(guestResponse), "refresh").value
      )
    }
    const guestId = (await valuesOf<{ user: { id: string } }>(guestResponse))
      .user.id

    await context.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    const response = await context.auth.handler(
      action(
        "verify_email_code_signin_email_code",
        {
          code: required(context.sentCodes.at(-1), "code").code,
          additionalFields: { referralCode: "ADA10", seats: 3 }
        },
        { cookies }
      )
    )
    const body = await valuesOf<{ user: Record<string, unknown> }>(response)

    expect(body.user.id).toBe(guestId)
    expect(body.user.type).toBe("user")
    expect(body.user.referralCode).toBe("ADA10")
    expect(body.user.seats).toBe(3)
  })

  it("drops them when a guest merges into an existing account, which nothing created", async () => {
    const context = await createTestServer(options)
    await verifyWith(context, "ada@example.com", { referralCode: "ADA10" })

    const guestResponse = await context.auth.handler(action("sign_in_as_guest"))
    const cookies = {
      ...refreshCookieFor(
        required(readRefreshCookie(guestResponse), "refresh").value
      )
    }

    await context.auth.handler(
      action("start_email_code_signin", { email: "ada@example.com" })
    )
    const response = await context.auth.handler(
      action(
        "verify_email_code_signin_email_code",
        {
          code: required(context.sentCodes.at(-1), "code").code,
          additionalFields: { referralCode: "STOLEN" }
        },
        { cookies }
      )
    )
    const body = await valuesOf<{ user: Record<string, unknown> }>(response)

    expect(body.user.referralCode).toBe("ADA10")
  })
})

describe("additionalFields on update", () => {
  it("accepts declared fields flat, beside name and image", async () => {
    const context = await createTestServer(options)
    const signInResponse = await verifyWith(context, "ada@example.com")
    const { token } = await valuesOf<{ token: string }>(signInResponse)

    const response = await context.auth.handler(
      action(
        "update_user",
        { name: "Ada", referralCode: "UPDATED", seats: 9 },
        { token }
      )
    )
    const user = await valuesOf<Record<string, unknown>>(response)

    expect(user.name).toBe("Ada")
    expect(user.referralCode).toBe("UPDATED")
    expect(user.seats).toBe(9)
  })

  it("answers 400 for a body that changes nothing, without touching the database", async () => {
    const context = await createTestServer(options)
    const signInResponse = await verifyWith(context, "ada@example.com")
    const { token } = await valuesOf<{ token: string }>(signInResponse)
    const update = vi.spyOn(context.db, "update")
    const insert = vi.spyOn(context.db, "insert")

    for (const body of [{}, { name: undefined }, { seats: undefined }]) {
      const response = await context.auth.handler(
        action("update_user", body, { token })
      )
      expect(response.status).toBe(400)
      expect(await errorCodeOf(response)).toBe("invalid_field")
    }
    expect(
      update.mock.calls.filter(([input]) => input.table === "users")
    ).toHaveLength(0)
    expect(insert).not.toHaveBeenCalled()
  })

  it("rejects a number that JSON parses to -Infinity", async () => {
    const context = await createTestServer(options)
    const signInResponse = await verifyWith(context, "ada@example.com")
    const { token } = await valuesOf<{ token: string }>(signInResponse)

    const response = await context.auth.handler(
      new Request(action("update_user", {}, { token }), {
        body: '{"action":"update_user","values":{"seats":-1e999}}'
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("still rejects identity fields and undeclared keys", async () => {
    const context = await createTestServer(options)
    const signInResponse = await verifyWith(context, "ada@example.com")
    const { token } = await valuesOf<{ token: string }>(signInResponse)

    for (const body of [
      { type: "admin" },
      { email: "new@example.com" },
      { somethingElse: 1 }
    ]) {
      const response = await context.auth.handler(
        action("update_user", body, { token })
      )
      expect(response.status).toBe(400)
    }
  })
})
