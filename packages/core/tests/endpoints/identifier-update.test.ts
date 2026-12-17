import { describe, expect, it, vi } from "vitest"
import type { PhoneNumberChangedNotificationContext } from "../../src/core/auth-options"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { CapturedCode } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import { readSetCookies, request } from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, insertUser } from "../helpers/rows"

const OLD = "ada@example.com"
const NEW = "ada@lovelace.example"
const UPDATE_COOKIE = "__Host-auth-ts.email-address-update"
const HOUR = 60 * 60 * 1000

const step = (
  server: TestServer,
  token: string,
  path: string,
  body?: Record<string, unknown>
) =>
  server.auth.handler(
    request("POST", `/api/auth/user/update-email/${path}`, { token, body })
  )

const setNew = (server: TestServer, token: string, newEmailAddress = NEW) =>
  step(server, token, "set-new-email-address", { newEmailAddress })

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "code").code

const codeOf = async (response: Response) =>
  ((await response.json()) as { code: string }).code

const flows = (server: TestServer) => server.db.rows("verifications")

async function verifiedUpdate(
  overrides: Parameters<typeof createTestServer>[0] = {}
) {
  const server = await createTestServer(overrides)
  const session = await signInWithCode(server, OLD)
  await startVerifiedAction(server, session.token, "/user/update-email/start")

  return { server, ...session }
}

describe("changing the email address", () => {
  it("sets the new address, codes it, then moves the account and tells the old one", async () => {
    const { server, token, user } = await verifiedUpdate()

    const set = await setNew(server, token)
    expect(set.status).toBe(204)
    const sent = required(server.sentCodes.at(-1), "code")
    expect(sent.destination).toBe(NEW)
    expect(sent.purpose).toBe("emailChange")
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "email_address_update",
      userId: user.id,
      identityVerified: true,
      emailAddress: NEW,
      phoneNumber: null
    })
    expect(flows(server)[0]?.emailCodeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flows(server)[0]?.emailCodeSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(flows(server))).not.toContain(sent.code)
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)

    const response = await step(server, token, "verify", { code: sent.code })
    expect(response.status).toBe(200)
    expect(
      ((await response.json()) as { emailAddress: string }).emailAddress
    ).toBe(NEW)
    expect(server.db.users()[0]?.emailAddress).toBe(NEW)
    expect(readSetCookies(response).get(UPDATE_COOKIE)?.attributes).toContain(
      "Max-Age=0"
    )
    expect(flows(server)).toEqual([])
    expect(server.sentEmailChanges[0]?.emailAddress).toBe(OLD)
    expect(server.sentEmailChanges[0]?.user.emailAddress).toBe(NEW)
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("holds the new address to the book's rules", async () => {
    const { server, token } = await verifiedUpdate()

    const upper = await setNew(server, token, "Ada@Example.com")
    expect(upper.status).toBe(400)
    expect(await codeOf(upper)).toBe("invalidEmailAddress")

    const missing = await step(server, token, "set-new-email-address", {})
    expect(missing.status).toBe(400)
    expect(await codeOf(missing)).toBe("invalidField")
    expect(flows(server)[0]?.emailAddress).toBeNull()
  })

  it("sets the new address once", async () => {
    const { server, token } = await verifiedUpdate()
    expect((await setNew(server, token)).status).toBe(204)
    const code = lastCode(server)

    const again = await setNew(server, token, "other@example.com")

    expect(again.status).toBe(409)
    expect(await codeOf(again)).toBe("newEmailAddressAlreadySet")
    expect(flows(server)[0]?.emailAddress).toBe(NEW)
    expect(server.sentCodes.at(-1)?.destination).toBe(NEW)
    expect((await step(server, token, "verify", { code })).status).toBe(200)
  })

  it("lets exactly one of two concurrent sets win", async () => {
    const { server, token } = await verifiedUpdate()

    const responses = await Promise.all([
      setNew(server, token, "one@example.com"),
      setNew(server, token, "two@example.com")
    ])

    expect(responses.map((response) => response.status).sort()).toEqual([
      204, 409
    ])
  })

  it("refuses to send or verify before a new address is set", async () => {
    const { server, token } = await verifiedUpdate()
    const sent = server.sentCodes.length

    const resend = await step(server, token, "send-code")
    expect(resend.status).toBe(409)
    expect(await codeOf(resend)).toBe("newEmailAddressNotSet")

    const verify = await step(server, token, "verify", { code: "AAAAAAAA" })
    expect(verify.status).toBe(409)
    expect(await codeOf(verify)).toBe("newEmailAddressNotSet")
    expect(server.sentCodes).toHaveLength(sent)
  })

  it("sends a new code to the new address, replacing the last", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const first = lastCode(server)

    const resend = await step(server, token, "send-code")

    expect(resend.status).toBe(204)
    const second = required(server.sentCodes.at(-1), "code")
    expect(second.destination).toBe(NEW)
    expect(second.purpose).toBe("emailChange")
    expect(second.code).not.toBe(first)
    const stale = await step(server, token, "verify", { code: first })
    expect(stale.status).toBe(401)
    expect(await codeOf(stale)).toBe("incorrectCode")
    expect(
      (await step(server, token, "verify", { code: second.code })).status
    ).toBe(200)
  })

  it("refuses an address another account signs in with, before and after the code", async () => {
    const { server, token } = await verifiedUpdate()
    await insertUser(server.db, { emailAddress: "grace@example.com" })

    const taken = await setNew(server, token, "grace@example.com")
    expect(taken.status).toBe(409)
    expect(await codeOf(taken)).toBe("emailTaken")
    expect(flows(server)[0]?.emailAddress).toBeNull()

    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { emailAddress: NEW })
    const late = await step(server, token, "verify", { code })
    expect(late.status).toBe(409)
    expect(await codeOf(late)).toBe("emailTaken")
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
    expect(flows(server)).toHaveLength(1)
    expect(readSetCookies(late).get(UPDATE_COOKIE)).toBeUndefined()
  })

  it("keeps the flow after emailTaken, so the same code works once the address is free", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { emailAddress: NEW })
    expect(await codeOf(await step(server, token, "verify", { code }))).toBe(
      "emailTaken"
    )

    await server.db.delete({
      table: "users",
      where: { emailAddress: { eq: NEW } }
    })
    const retried = await step(server, token, "verify", { code })

    expect(retried.status).toBe(200)
    expect(server.db.users()[0]?.emailAddress).toBe(NEW)
    expect(flows(server)).toEqual([])
  })

  it("keeps the flow after emailTaken, so it can be cancelled", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { emailAddress: NEW })
    expect(await codeOf(await step(server, token, "verify", { code }))).toBe(
      "emailTaken"
    )

    const cancelled = await step(server, token, "cancel")

    expect(cancelled.status).toBe(204)
    expect(flows(server)).toEqual([])
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
  })

  it("answers emailTaken when another account wins the address mid-update", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)

    const update = server.db.update.bind(server.db)
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (query.table === "users" && "emailAddress" in query.values) {
        await insertUser(server.db, { emailAddress: NEW })
      }
      return update(query)
    })

    const response = await step(server, token, "verify", { code })
    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("emailTaken")
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
    expect(flows(server)).toMatchObject([{ identityVerified: true }])
  })

  it("limits guesses per new address, five then 429", async () => {
    const { server, token } = await verifiedUpdate({
      rateLimit: { storage: "database" }
    })
    await setNew(server, token)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await step(server, token, "verify", { code: "WRONG234" })
      expect(wrong.status).toBe(401)
      expect(await codeOf(wrong)).toBe("incorrectCode")
    }
    const limited = await step(server, token, "verify", {
      code: lastCode(server)
    })
    expect(limited.status).toBe(429)
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `guess:${NEW}`
    )
  })

  it("limits sends per new address, across set and resend", async () => {
    const { server, token } = await verifiedUpdate({
      rateLimit: { storage: "database" }
    })

    const statuses = [(await setNew(server, token)).status]
    for (let send = 0; send < 5; send++) {
      statuses.push((await step(server, token, "send-code")).status)
    }

    expect(statuses).toEqual([204, 204, 204, 204, 204, 429])
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `send:${NEW}`
    )
  })

  it("needs the update's own token: another flow's will not do", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server, OLD)
    const bearer = { "x-auth-transport": "bearer" }
    const started = await server.auth.handler(
      request("POST", "/api/auth/user/update-email/start", {
        token,
        headers: bearer
      })
    )
    const tokens = (await started.json()) as Record<string, string>
    await server.auth.handler(
      request("POST", "/api/auth/user/verify/send-code", {
        token,
        headers: bearer,
        body: {
          identityVerificationSessionToken:
            tokens.identityVerificationSessionToken
        }
      })
    )
    await server.auth.handler(
      request("POST", "/api/auth/user/verify", {
        token,
        headers: bearer,
        body: {
          code: lastCode(server),
          identityVerificationSessionToken:
            tokens.identityVerificationSessionToken
        }
      })
    )
    const set = (emailAddressUpdateSessionToken: string | undefined) =>
      server.auth.handler(
        request("POST", "/api/auth/user/update-email/set-new-email-address", {
          token,
          headers: bearer,
          body: { newEmailAddress: NEW, emailAddressUpdateSessionToken }
        })
      )

    for (const wrong of [
      undefined,
      "made-up",
      tokens.identityVerificationSessionToken
    ]) {
      const response = await set(wrong)
      expect(response.status).toBe(401)
      expect(await codeOf(response)).toBe("invalidCode")
    }
    expect((await set(tokens.emailAddressUpdateSessionToken)).status).toBe(204)
  })

  it("binds the update to the session that started it", async () => {
    const { server, token } = await verifiedUpdate()
    const other = await signInAgain(server, OLD)

    const elsewhere = await setNew(server, other.token)

    expect(elsewhere.status).toBe(403)
    expect(await codeOf(elsewhere)).toBe("sessionMismatch")
    expect(flows(server)).toHaveLength(1)
    expect((await setNew(server, token)).status).toBe(204)
  })

  it("never spends a sign-in code as an email change", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { emailAddress: NEW }
      })
    )

    const crossed = await step(server, token, "verify", {
      code: lastCode(server)
    })
    expect(crossed.status).toBe(401)
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
  })

  it("moves the address once: a second verify finds nothing", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    expect((await step(server, token, "verify", { code })).status).toBe(200)

    const again = await server.auth.handler(
      request("POST", "/api/auth/user/update-email/verify", {
        token,
        body: { code },
        cookies: { [UPDATE_COOKIE]: "gone.gone" }
      })
    )

    expect(again.status).toBe(401)
    expect(await codeOf(again)).toBe("invalidCode")
    expect(server.sentEmailChanges).toHaveLength(1)
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    const { server, token } = await verifiedUpdate({
      rateLimit: { guesses: { capacity: 100, refill: "1m" } }
    })
    await setNew(server, token)
    const code = lastCode(server)

    const responses = await Promise.all(
      Array.from({ length: 6 }, () => step(server, token, "verify", { code }))
    )

    const statuses = responses.map((response) => response.status).sort()
    expect(statuses[0]).toBe(200)
    for (const status of statuses.slice(1)) expect([401, 409]).toContain(status)
    expect(server.sentEmailChanges).toHaveLength(1)
    expect(flows(server)).toEqual([])
  })

  it.each([
    {
      when: "without transaction, before it moves the account, and again after",
      transaction: false,
      atMove: [
        ["email_address_update", expect.any(String)],
        ["account_deletion", null],
        ["account_deletion", null]
      ]
    },
    {
      when: "with transaction, in the same write as the move",
      transaction: true,
      atMove: [
        ["email_address_update", expect.any(String)],
        ["account_deletion", null],
        ["account_deletion", expect.any(String)],
        ["email_code_signin", expect.any(String)]
      ]
    }
  ])(
    "stops the codes sent to the old address $when",
    async ({ transaction, atMove }) => {
      const { server, token, user } = await verifiedUpdate({
        database: createMemoryDatabase({ transaction })
      })
      const other = await signInAgain(server, OLD)
      const bearer = { "x-auth-transport": "bearer" }
      const deletion = await server.auth.handler(
        request("POST", "/api/auth/user/delete/start", {
          token: other.token,
          headers: bearer
        })
      )
      const { identityVerificationSessionToken } = (await deletion.json()) as {
        identityVerificationSessionToken: string
      }
      await server.auth.handler(
        request("POST", "/api/auth/user/verify/send-code", {
          token: other.token,
          headers: bearer,
          body: { identityVerificationSessionToken }
        })
      )
      const identityCode = lastCode(server)
      const signIn = await server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress: OLD },
          headers: bearer
        })
      )
      const { signInSessionToken } = (await signIn.json()) as {
        signInSessionToken: string
      }
      const signInCode = lastCode(server)
      const stranger = await insertFlow(server.db, {
        userId: "someone-else",
        verifyingAction: "email_code_signin",
        emailCodeHash: "hash",
        emailCodeSalt: "salt"
      })
      await setNew(server, token)

      const identityRow = required(
        flows(server).find((flow) => flow.verifyingActionId),
        "identity check"
      )
      const codes = () =>
        flows(server)
          .filter((flow) => flow.userId === user.id)
          .map((flow) => [flow.verifyingAction, flow.emailCodeHash])
      let beforeMove: ReturnType<typeof codes> | undefined
      const update = server.db.update.bind(server.db)
      vi.spyOn(server.db, "update").mockImplementation(async (query) => {
        if (query.table === "users" && !beforeMove) {
          beforeMove = codes()
          await insertFlow(server.db, {
            userId: user.id,
            verifyingAction: "email_code_signin",
            emailCodeHash: "late",
            emailCodeSalt: "salt"
          })
          await update({
            table: "verifications",
            where: { id: { eq: identityRow.id } },
            values: { emailCodeHash: "late", emailCodeSalt: "salt" }
          })
        }
        return update(query)
      })
      const moved = await step(server, token, "verify", {
        code: lastCode(server)
      })
      expect(moved.status).toBe(200)
      expect(beforeMove).toEqual(atMove)

      const staleSignIn = await server.auth.handler(
        request("POST", "/api/auth/sign-in/code", {
          body: { code: signInCode, signInSessionToken }
        })
      )
      expect(staleSignIn.status).toBe(401)
      const staleIdentity = await server.auth.handler(
        request("POST", "/api/auth/user/verify", {
          token: other.token,
          headers: bearer,
          body: { code: identityCode, identityVerificationSessionToken }
        })
      )
      expect(staleIdentity.status).toBe(409)
      expect(await codeOf(staleIdentity)).toBe("emailCodeNotIssued")

      expect(
        flows(server).map((flow) => [
          flow.userId,
          flow.verifyingAction,
          flow.emailCodeHash
        ])
      ).toEqual([
        [user.id, "account_deletion", null],
        [user.id, "account_deletion", null],
        [stranger.userId, "email_code_signin", "hash"]
      ])
    }
  )

  it("refuses a code a resend replaced between the check and the claim", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const stale = lastCode(server)

    const update = server.db.update.bind(server.db)
    let raced: number | undefined
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (raced === undefined && query.table === "verifications") {
        raced = 0
        raced = (await step(server, token, "send-code")).status
      }
      return update(query)
    })
    const response = await step(server, token, "verify", { code: stale })

    expect(raced).toBe(204)
    expect(response.status).toBe(409)
    expect(await codeOf(response)).toBe("conflict")
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
    const fresh = await step(server, token, "verify", {
      code: lastCode(server)
    })
    expect(fresh.status).toBe(200)
  })

  it("delivers no sign-in code to an address the account left mid-send", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    const bearer = { "x-auth-transport": "bearer" }
    const send = async (emailAddress: string) => {
      const response = await server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { emailAddress },
          headers: bearer
        })
      )
      const body = (await response.json()) as { signInSessionToken: string }
      return {
        token: body.signInSessionToken,
        shape: {
          status: response.status,
          cookies: response.headers.getSetCookie(),
          fields: Object.keys(body),
          length: body.signInSessionToken.length
        }
      }
    }

    const select = server.db.select.bind(server.db)
    let moved: number | undefined
    const racing = vi
      .spyOn(server.db, "select")
      .mockImplementation(async (query) => {
        const rows = await select(query)
        if (moved === undefined && query.table === "users") {
          moved = 0
          moved = (await step(server, token, "verify", { code })).status
        }
        return rows
      })
    const raced = await send(OLD)
    racing.mockRestore()

    expect(moved).toBe(200)
    expect(server.db.users()[0]?.emailAddress).toBe(NEW)
    expect(lastCode(server)).toBe(code)
    expect(flows(server)).toEqual([])
    const normal = await send(NEW)
    expect(raced.shape).toEqual(normal.shape)
    const stale = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code, signInSessionToken: raced.token }
      })
    )
    expect(stale.status).toBe(401)
    expect(await codeOf(stale)).toBe("invalidCode")
  })

  it("delivers no identity code to an address the account left mid-send", async () => {
    const { server, token } = await verifiedUpdate()
    const other = await signInAgain(server, OLD)
    const bearer = { "x-auth-transport": "bearer" }
    const deletion = await server.auth.handler(
      request("POST", "/api/auth/user/delete/start", {
        token: other.token,
        headers: bearer
      })
    )
    const { identityVerificationSessionToken } = (await deletion.json()) as {
      identityVerificationSessionToken: string
    }
    const sendIdentityCode = () =>
      server.auth.handler(
        request("POST", "/api/auth/user/verify/send-code", {
          token: other.token,
          headers: bearer,
          body: { identityVerificationSessionToken }
        })
      )
    await setNew(server, token)
    const code = lastCode(server)

    const update = server.db.update.bind(server.db)
    let moved: number | undefined
    const racing = vi
      .spyOn(server.db, "update")
      .mockImplementation(async (query) => {
        if (
          moved === undefined &&
          query.table === "verifications" &&
          "emailCodeHash" in query.values
        ) {
          moved = 0
          moved = (await step(server, token, "verify", { code })).status
        }
        return update(query)
      })
    const raced = await sendIdentityCode()
    racing.mockRestore()

    expect(moved).toBe(200)
    expect(raced.status).toBe(401)
    expect(await codeOf(raced)).toBe("invalidCode")
    expect(lastCode(server)).toBe(code)
    expect(flows(server).map((flow) => flow.emailCodeHash)).toEqual([
      null,
      null
    ])

    expect((await sendIdentityCode()).status).toBe(204)
    expect(server.sentCodes.at(-1)).toMatchObject({
      destination: NEW,
      purpose: "identity"
    })
  })

  it("expires an hour after it was started", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    const age = (milliseconds: number) =>
      server.db.update({
        table: "verifications",
        where: { id: { eq: required(flows(server)[0], "flow").id } },
        values: { createdAt: new Date(Date.now() - milliseconds) }
      })

    await age(HOUR)
    const late = await step(server, token, "verify", { code })
    expect(late.status).toBe(401)
    expect(await codeOf(late)).toBe("invalidCode")
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)

    await age(HOUR - 60_000)
    expect((await step(server, token, "verify", { code })).status).toBe(200)
  })

  it("cancels by deleting the update, new address and code with it", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)

    const cancelled = await step(server, token, "cancel")

    expect(cancelled.status).toBe(204)
    expect(flows(server)).toEqual([])
    const spent = await server.auth.handler(
      request("POST", "/api/auth/user/update-email/verify", {
        token,
        body: { code },
        cookies: { [UPDATE_COOKIE]: "gone.gone" }
      })
    )
    expect(spent.status).toBe(401)
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
  })

  it("does not roll the new address back when delivery fails", async () => {
    let failing = false
    const sentCodes: CapturedCode[] = []
    const server = {
      ...(await createTestServer({
        email: {
          sendCode: ({ emailAddress, code, locale, purpose, headers }) => {
            if (failing) throw new Error("mail is down")
            sentCodes.push({
              channel: "email",
              destination: emailAddress,
              code,
              locale,
              purpose,
              headers
            })
          }
        }
      })),
      sentCodes
    }
    const { token } = await signInWithCode(server, OLD)
    await startVerifiedAction(server, token, "/user/update-email/start")
    failing = true

    const failed = await setNew(server, token)
    failing = false

    expect(failed.status).toBe(500)
    expect(flows(server)[0]?.emailAddress).toBe(NEW)
    expect((await step(server, token, "send-code")).status).toBe(204)
    expect(sentCodes.at(-1)?.destination).toBe(NEW)
    expect(
      (await step(server, token, "verify", { code: lastCode(server) })).status
    ).toBe(200)
  })
})

describe("changing the phone number", () => {
  it("runs the email flow for a number: normalized, coded, moved, the old number told", async () => {
    const texts: CapturedCode[] = []
    const told: PhoneNumberChangedNotificationContext[] = []
    const server = await createTestServer({
      sms: {
        sendCode: ({ phoneNumber, code, locale, purpose, headers }) => {
          texts.push({
            channel: "sms",
            destination: phoneNumber,
            code,
            locale,
            purpose,
            headers
          })
        },
        sendPhoneNumberChangedNotification: (notice) => {
          told.push(notice)
        }
      }
    })
    const { token, user } = await signInWithCode(server, OLD)
    await insertUser(server.db, { phoneNumber: "+15550100199" })
    const call = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/update-phone/${path}`, { token, body })
      )

    const early = await call("set-new-phone-number", {
      newPhoneNumber: "+1 (555) 010-0100"
    })
    expect(early.status).toBe(401)
    await startVerifiedAction(server, token, "/user/update-phone/start")

    for (const unset of [
      await call("send-code"),
      await call("verify", { code: "AAAAAAAA" })
    ]) {
      expect(unset.status).toBe(409)
      expect(await codeOf(unset)).toBe("newPhoneNumberNotSet")
    }

    const taken = await call("set-new-phone-number", {
      newPhoneNumber: "+1 (555) 010-0199"
    })
    expect(taken.status).toBe(409)
    expect(await codeOf(taken)).toBe("phoneNumberTaken")

    const set = await call("set-new-phone-number", {
      newPhoneNumber: "+1 (555) 010-0100"
    })
    expect(set.status).toBe(204)
    expect(texts[0]?.destination).toBe("+15550100100")
    expect(texts[0]?.purpose).toBe("phoneChange")
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "phone_number_update",
      userId: user.id,
      phoneNumber: "+15550100100",
      emailAddress: null,
      emailCodeHash: null
    })
    expect(flows(server)[0]?.phoneCodeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flows(server)[0]?.phoneCodeSalt).toMatch(/^[0-9a-f]{64}$/)

    const again = await call("set-new-phone-number", {
      newPhoneNumber: "+15550100111"
    })
    expect(again.status).toBe(409)
    expect(await codeOf(again)).toBe("newPhoneNumberAlreadySet")

    const wrong = await call("verify", { code: "WRONG234" })
    expect(wrong.status).toBe(401)

    expect((await call("send-code")).status).toBe(204)
    const done = await call("verify", {
      code: required(texts.at(-1), "text").code
    })
    expect(done.status).toBe(200)
    expect(server.db.users()[0]?.phoneNumber).toBe("+15550100100")
    expect(server.db.users()[0]?.emailAddress).toBe(OLD)
    expect(told).toEqual([])
    expect(
      readSetCookies(done).get("__Host-auth-ts.phone-number-update")?.attributes
    ).toContain("Max-Age=0")
    expect(flows(server)).toEqual([])
  })

  it("keeps the flow after phoneNumberTaken, to retry or cancel", async () => {
    const texts: { phoneNumber: string; code: string }[] = []
    const server = await createTestServer({
      sms: { sendCode: (context) => void texts.push(context) }
    })
    const { token } = await signInWithCode(server, OLD)
    const call = (path: string, body?: Record<string, unknown>) =>
      server.auth.handler(
        request("POST", `/api/auth/user/update-phone/${path}`, { token, body })
      )
    await startVerifiedAction(server, token, "/user/update-phone/start")
    await call("set-new-phone-number", { newPhoneNumber: "+15550100100" })
    const { code } = required(texts.at(-1), "text")
    await insertUser(server.db, { phoneNumber: "+15550100100" })

    const taken = await call("verify", { code })
    expect(taken.status).toBe(409)
    expect(await codeOf(taken)).toBe("phoneNumberTaken")
    expect(flows(server)).toHaveLength(1)

    await server.db.delete({
      table: "users",
      where: { phoneNumber: { eq: "+15550100100" } }
    })
    await insertUser(server.db, { phoneNumber: "+15550100100" })
    expect(await codeOf(await call("verify", { code }))).toBe(
      "phoneNumberTaken"
    )
    expect((await call("cancel")).status).toBe(204)
    expect(flows(server)).toEqual([])

    await startVerifiedAction(server, token, "/user/update-phone/start")
    await call("set-new-phone-number", { newPhoneNumber: "+15550100111" })
    const next = required(texts.at(-1), "text").code
    await insertUser(server.db, { phoneNumber: "+15550100111" })
    expect(await codeOf(await call("verify", { code: next }))).toBe(
      "phoneNumberTaken"
    )
    await server.db.delete({
      table: "users",
      where: { phoneNumber: { eq: "+15550100111" } }
    })
    expect((await call("verify", { code: next })).status).toBe(200)
    expect(server.db.users()[0]?.phoneNumber).toBe("+15550100111")
  })

  it("stops texted codes for the old number, and tells it", async () => {
    const texts: { phoneNumber: string; code: string }[] = []
    const told: PhoneNumberChangedNotificationContext[] = []
    const server = await createTestServer({
      sms: {
        sendCode: (context) => void texts.push(context),
        sendPhoneNumberChangedNotification: (notice) => void told.push(notice)
      }
    })
    const send = () =>
      server.auth.handler(
        request("POST", "/api/auth/sign-in/send-code", {
          body: { phoneNumber: "+15550100100" },
          headers: { "x-auth-transport": "bearer" }
        })
      )
    await send()
    const signedIn = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: {
          code: required(texts[0], "text").code,
          signInSessionToken: required(
            server.db.rows("verifications")[0],
            "flow"
          ).id
        }
      })
    )
    expect(signedIn.status).toBe(401)
    await server.auth.handler(
      request("POST", "/api/auth/sign-in/send-code", {
        body: { phoneNumber: "+15550100100" }
      })
    )
    const browser = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: required(texts.at(-1), "text").code }
      })
    )
    const { token } = (await browser.json()) as { token: string }
    const stale = (await (await send()).json()) as {
      signInSessionToken: string
    }
    const staleCode = required(texts.at(-1), "text").code

    await server.auth.handler(
      request("POST", "/api/auth/user/update-phone/start", { token })
    )
    await server.auth.handler(
      request("POST", "/api/auth/user/verify/send-code", { token })
    )
    await server.auth.handler(
      request("POST", "/api/auth/user/verify", {
        token,
        body: { code: required(texts.at(-1), "text").code }
      })
    )
    await server.auth.handler(
      request("POST", "/api/auth/user/update-phone/set-new-phone-number", {
        token,
        body: { newPhoneNumber: "+15550100111" }
      })
    )
    const moved = await server.auth.handler(
      request("POST", "/api/auth/user/update-phone/verify", {
        token,
        body: { code: required(texts.at(-1), "text").code }
      })
    )
    expect(moved.status).toBe(200)
    expect(told[0]?.phoneNumber).toBe("+15550100100")

    const spent = await server.auth.handler(
      request("POST", "/api/auth/sign-in/code", {
        body: { code: staleCode, ...stale }
      })
    )
    expect(spent.status).toBe(401)
  })
})
