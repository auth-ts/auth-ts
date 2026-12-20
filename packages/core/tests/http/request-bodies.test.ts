import { describe, expect, it } from "vitest"
import { createTestServer } from "../helpers/create-test-server"
import { action, errorCodeOf, request, valuesOf } from "../helpers/request"
import { required } from "../helpers/required"
import { selectRow } from "../helpers/rows"

type TestContext = Awaited<ReturnType<typeof createTestServer>>

async function signIn(context: TestContext, email: string) {
  await context.auth.handler(action("start_email_code_signin", { email }))
  const response = await context.auth.handler(
    action("verify_email_code_signin_email_code", {
      code: required(context.sentCodes.at(-1), "code").code
    })
  )

  return valuesOf<{ user: { id: string }; token: string }>(response)
}

describe("what a request body may name", () => {
  it("refuses a token in the body, which would outrank the header", async () => {
    const context = await createTestServer()
    const alice = await signIn(context, "alice@example.com")
    const bob = await signIn(context, "bob@example.com")

    const response = await context.auth.handler(
      action(
        "update_user",
        { name: "WHO AM I", token: alice.token },
        { token: bob.token }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
    for (const user of [alice, bob]) {
      expect(
        (await selectRow(context.db, "users", { id: { eq: user.user.id } }))
          ?.name
      ).toBeNull()
    }
  })

  it("refuses a key no endpoint declared, rather than ignoring it", async () => {
    const context = await createTestServer()

    const response = await context.auth.handler(
      action("start_email_code_signin", {
        email: "ada@example.com",
        plan: "enterprise"
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
    expect(context.sentCodes).toHaveLength(0)
  })

  it("refuses a key beside the action and its values", async () => {
    const context = await createTestServer()

    const response = await context.auth.handler(
      request("POST", "/api/auth/action", {
        body: {
          action: "start_email_code_signin",
          values: { email: "ada@example.com" },
          plan: "enterprise"
        }
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
    expect(context.sentCodes).toHaveLength(0)
  })

  it("refuses a JSON body that is not an object, with a 400 rather than a 500", async () => {
    const context = await createTestServer()

    for (const body of [null, [], "ada@example.com", 123]) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/action", { body })
      )

      expect(response.status, JSON.stringify(body)).toBe(400)
      expect(await errorCodeOf(response), JSON.stringify(body)).toBe(
        "invalid_field"
      )
    }
    expect(context.sentCodes).toHaveLength(0)
  })

  it("refuses values that are not an object", async () => {
    const context = await createTestServer()

    for (const values of [null, [], "ada@example.com", 123, undefined]) {
      const response = await context.auth.handler(
        request("POST", "/api/auth/action", {
          body: { action: "start_email_code_signin", values }
        })
      )

      expect(response.status, JSON.stringify(values)).toBe(400)
      expect(await errorCodeOf(response), JSON.stringify(values)).toBe(
        "invalid_field"
      )
    }
    expect(context.sentCodes).toHaveLength(0)
  })

  it("refuses a body that is not valid JSON, rather than reading it as empty", async () => {
    const context = await createTestServer()
    const response = await context.auth.handler(
      new Request("https://app.example.com/api/auth/action", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "same-origin"
        },
        body: '{"action":"sign_out","values":'
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("refuses a field that exists on the user but cannot be posted", async () => {
    const context = await createTestServer()
    const ada = await signIn(context, "ada@example.com")

    const response = await context.auth.handler(
      action(
        "update_user",
        { email: "someone-else@example.com" },
        { token: ada.token }
      )
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
  })

  it("still takes a declared additional field in the values", async () => {
    const context = await createTestServer({
      user: { additionalFields: { plan: "string" } }
    })
    const ada = await signIn(context, "ada@example.com")

    const response = await context.auth.handler(
      action("update_user", { name: "Ada", plan: "pro" }, { token: ada.token })
    )

    expect(response.status).toBe(200)
    expect(
      await selectRow(context.db, "users", { id: { eq: ada.user.id } })
    ).toMatchObject({ name: "Ada", plan: "pro" })
  })
})

describe("how large a request body may be", () => {
  const post = (init: RequestInit & { body: BodyInit }) =>
    new Request("https://app.example.com/api/auth/action", {
      method: "POST",
      ...init,
      headers: {
        "sec-fetch-site": "same-origin",
        "content-type": "application/json",
        ...init.headers
      }
    })
  const padded = (bytes: number) => {
    const head =
      '{"action":"start_email_code_signin","values":{"email":"ada@example.com","pad":"'
    return `${head}${"x".repeat(bytes - head.length - 3)}"}}`
  }

  it("takes a body of exactly 16 KiB and refuses one byte more by its length", async () => {
    const context = await createTestServer()

    const atCap = await context.auth.handler(post({ body: padded(16 * 1024) }))
    expect(await errorCodeOf(atCap)).toBe("invalid_field")

    const over = await context.auth.handler(
      post({ body: padded(16 * 1024 + 1) })
    )
    expect(over.status).toBe(413)
    expect(await errorCodeOf(over)).toBe("payload_too_large")
  })

  it("stops reading a chunked body the moment it passes the cap", async () => {
    const context = await createTestServer()
    const chunk = new TextEncoder().encode("x".repeat(1024))
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled > 64) controller.close()
        else controller.enqueue(chunk)
      }
    })

    const response = await context.auth.handler(
      post({ body: stream, duplex: "half" } as RequestInit & { body: BodyInit })
    )

    expect(response.status).toBe(413)
    expect(pulled).toBeLessThan(64)
  })

  it("reads empty values as no fields", async () => {
    const context = await createTestServer({ guest: true })
    const response = await context.auth.handler(action("sign_in_as_guest"))

    expect(response.status).toBe(200)
  })

  it("refuses an empty body, which names no action", async () => {
    const context = await createTestServer({ guest: true })
    const response = await context.auth.handler(
      new Request("https://app.example.com/api/auth/action", {
        method: "POST",
        headers: {
          "sec-fetch-site": "same-origin",
          "content-type": "application/json"
        }
      })
    )

    expect(response.status).toBe(400)
    expect(await errorCodeOf(response)).toBe("invalid_field")
    expect(context.db.users()).toHaveLength(0)
  })
})
