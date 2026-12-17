import { describe, expect, it } from "vitest"
import { resolveCodeIdentifier } from "../../src/verification-code/resolve-code-identifier"
import { createTestInternals } from "../helpers/create-test-internals"
import { createTestServer } from "../helpers/create-test-server"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

describe("resolveCodeIdentifier", () => {
  it("takes an email as sent, and refuses one the book would", async () => {
    // Never modified: what the user typed is what is stored and shown.
    const { internals } = await createTestInternals()
    expect(
      resolveCodeIdentifier(internals, { emailAddress: "ada@example.com" })
    ).toEqual({ kind: "emailAddress", value: "ada@example.com" })

    const invalid = expect.objectContaining({
      code: "invalidEmailAddress",
      status: 400
    })
    for (const emailAddress of [
      "Ada@Example.COM",
      " ada@example.com ",
      "ada",
      "ada@",
      "@example.com",
      "ada@example",
      `${"a".repeat(101 - "@example.com".length)}@example.com`
    ]) {
      expect(
        () => resolveCodeIdentifier(internals, { emailAddress }),
        emailAddress
      ).toThrow(invalid)
    }
  })

  it("requires exactly one identifier", async () => {
    const { internals } = await createTestInternals()
    const invalid = expect.objectContaining({ code: "invalidField" })

    expect(() => resolveCodeIdentifier(internals, {})).toThrow(invalid)
    expect(() =>
      resolveCodeIdentifier(internals, {
        emailAddress: "ada@example.com",
        phoneNumber: "+15555550123"
      })
    ).toThrow(invalid)
  })

  it("rejects a phone code when no sms sender is configured", async () => {
    const { internals } = await createTestInternals()
    expect(() =>
      resolveCodeIdentifier(internals, { phoneNumber: "+15555550123" })
    ).toThrow(expect.objectContaining({ code: "channelNotConfigured" }))
  })

  it("accepts and normalizes a phone number when sms is configured", async () => {
    const { internals } = await createTestInternals({
      sms: { sendCode: () => undefined }
    })
    expect(
      resolveCodeIdentifier(internals, { phoneNumber: "+1 (555) 555-0123" })
    ).toEqual({ kind: "phoneNumber", value: "+15555550123" })
  })
})

describe("verificationCode and rateLimit options", () => {
  const send = (auth: { handler: (request: Request) => Promise<Response> }) =>
    auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: "ada@example.com" }
      })
    )
  const verify = (
    auth: { handler: (request: Request) => Promise<Response> },
    code: string
  ) =>
    auth.handler(request("POST", "/api/auth/sign-in/code", { body: { code } }))

  it("honours a numeric alphabet and a longer code", async () => {
    const formatted: string[] = []
    const { auth } = await createTestServer({
      verificationCode: { alphabet: "numeric", length: 9 },
      email: {
        sendCode: ({ code, formattedCode }) =>
          void formatted.push(code, formattedCode)
      }
    })

    await send(auth)

    const [code, formattedCode] = formatted
    expect(code).toMatch(/^\d{9}$/)
    expect(formattedCode).toBe(`${code?.slice(0, 5)}-${code?.slice(5)}`)
    expect((await verify(auth, required(formattedCode, "code"))).status).toBe(
      200
    )
  })

  it("keeps the send limit on when rateLimit is passed as false", async () => {
    const { auth, sentCodes } = await createTestServer({
      // @ts-expect-error the option takes no false
      rateLimit: false
    })

    for (let count = 0; count < 5; count++) {
      expect((await send(auth)).status).toBe(200)
    }

    expect((await send(auth)).status).toBe(429)
    expect(sentCodes).toHaveLength(5)
  })

  it("keeps the guess limit on when rateLimit is passed as false", async () => {
    const { auth, sentCodes } = await createTestServer({
      // @ts-expect-error the option takes no false
      rateLimit: false
    })
    await send(auth)

    for (let count = 0; count < 5; count++) {
      expect((await verify(auth, "????????")).status).toBe(401)
    }
    const limited = await verify(auth, required(sentCodes[0], "code").code)
    expect(limited.status).toBe(429)
  })
})
