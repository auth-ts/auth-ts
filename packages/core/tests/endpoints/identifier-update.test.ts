import { describe, expect, it, vi } from "vitest"
import type { PhoneNumberChangedNotificationContext } from "../../src/core/auth-options"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "../helpers/before-write"
import type { CapturedCode } from "../helpers/create-test-internals"
import type { TestServer } from "../helpers/create-test-server"
import { createTestServer } from "../helpers/create-test-server"
import {
  signInAgain,
  signInWithCode,
  startVerifiedAction
} from "../helpers/flows"
import {
  action,
  errorCodeOf,
  readSetCookies,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"
import { insertFlow, insertUser } from "../helpers/rows"

const OLD = "ada@example.com"
const NEW = "ada@lovelace.example"
const UPDATE_COOKIE = "__Host-auth-ts.email-update"
const HOUR = 60 * 60 * 1000

const step = (
  server: TestServer,
  token: string,
  name: string,
  values?: Record<string, unknown>
) => server.auth.handler(action(name, values, { token }))

const setNew = (server: TestServer, token: string, newEmail = NEW) =>
  step(server, token, "set_email_address_update_new_email_address", {
    newEmail
  })

const lastCode = (server: TestServer) =>
  required(server.sentCodes.at(-1), "code").code

const flows = (server: TestServer) => server.db.rows("verifications")

async function verifiedUpdate(
  overrides: Parameters<typeof createTestServer>[0] = {}
) {
  const server = await createTestServer(overrides)
  const session = await signInWithCode(server, OLD)
  await startVerifiedAction(server, session.token, "start_email_address_update")

  return { server, ...session }
}

describe("changing the email address", () => {
  it("sets the new address, codes it, then moves the account and tells the old one", async () => {
    const { server, token, user } = await verifiedUpdate()

    const set = await setNew(server, token)
    expect(set.status).toBe(200)
    const sent = required(server.sentCodes.at(-1), "code")
    expect(sent.destination).toBe(NEW)
    expect(sent.purpose).toBe("emailChange")
    expect(flows(server)).toHaveLength(1)
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "email_address_update",
      userId: user.id,
      identityVerified: true,
      email: NEW,
      phoneNumber: null
    })
    expect(flows(server)[0]?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flows(server)[0]?.codeSalt).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(flows(server))).not.toContain(sent.code)
    expect(server.db.users()[0]?.email).toBe(OLD)

    const response = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code: sent.code }
    )
    expect(response.status).toBe(200)
    expect((await valuesOf<{ email: string }>(response)).email).toBe(NEW)
    expect(server.db.users()[0]?.email).toBe(NEW)
    expect(readSetCookies(response).has(UPDATE_COOKIE)).toBe(false)
    expect(flows(server)).toEqual([])
    expect(server.sentEmailChanges[0]?.email).toBe(OLD)
    expect(server.sentEmailChanges[0]?.user.email).toBe(NEW)
    expect(server.db.sessions()).toHaveLength(1)
  })

  it("holds the new address to the book's rules", async () => {
    const { server, token } = await verifiedUpdate()

    const upper = await setNew(server, token, "Ada@Example.com")
    expect(upper.status).toBe(400)
    expect(await errorCodeOf(upper)).toBe("invalid_email_address")

    const missing = await step(
      server,
      token,
      "set_email_address_update_new_email_address",
      {}
    )
    expect(missing.status).toBe(400)
    expect(await errorCodeOf(missing)).toBe("invalid_field")
    expect(flows(server)[0]?.email).toBeNull()
  })

  it("sets the new address once", async () => {
    const { server, token } = await verifiedUpdate()
    expect((await setNew(server, token)).status).toBe(200)
    const code = lastCode(server)

    const again = await setNew(server, token, "other@example.com")

    expect(again.status).toBe(409)
    expect(await errorCodeOf(again)).toBe("new_email_address_already_set")
    expect(flows(server)[0]?.email).toBe(NEW)
    expect(server.sentCodes.at(-1)?.destination).toBe(NEW)
    expect(
      (
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      ).status
    ).toBe(200)
  })

  it("lets exactly one of two concurrent sets win", async () => {
    const { server, token } = await verifiedUpdate()

    const responses = await Promise.all([
      setNew(server, token, "one@example.com"),
      setNew(server, token, "two@example.com")
    ])

    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 409
    ])
  })

  it("refuses to send or verify before a new address is set", async () => {
    const { server, token } = await verifiedUpdate()
    const sent = server.sentCodes.length

    const resend = await step(
      server,
      token,
      "send_email_address_update_new_email_address_verification_code"
    )
    expect(resend.status).toBe(409)
    expect(await errorCodeOf(resend)).toBe("new_email_address_not_set")

    const verify = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code: "AAAAAAAA" }
    )
    expect(verify.status).toBe(409)
    expect(await errorCodeOf(verify)).toBe("new_email_address_not_set")
    expect(server.sentCodes).toHaveLength(sent)
  })

  it("sends a new code to the new address, replacing the last", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const first = lastCode(server)

    const resend = await step(
      server,
      token,
      "send_email_address_update_new_email_address_verification_code"
    )

    expect(resend.status).toBe(200)
    const second = required(server.sentCodes.at(-1), "code")
    expect(second.destination).toBe(NEW)
    expect(second.purpose).toBe("emailChange")
    expect(second.code).not.toBe(first)
    const stale = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code: first }
    )
    expect(stale.status).toBe(401)
    expect(await errorCodeOf(stale)).toBe("incorrect_verification_code")
    expect(
      (
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code: second.code }
        )
      ).status
    ).toBe(200)
  })

  it("refuses an address another account signs in with, before and after the code", async () => {
    const { server, token } = await verifiedUpdate()
    await insertUser(server.db, { email: "grace@example.com" })

    const taken = await setNew(server, token, "grace@example.com")
    expect(taken.status).toBe(409)
    expect(await errorCodeOf(taken)).toBe("email_address_already_used")
    expect(flows(server)[0]?.email).toBeNull()

    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { email: NEW })
    const late = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code }
    )
    expect(late.status).toBe(409)
    expect(await errorCodeOf(late)).toBe("email_address_already_used")
    expect(server.db.users()[0]?.email).toBe(OLD)
    expect(flows(server)).toHaveLength(1)
    expect(readSetCookies(late).get(UPDATE_COOKIE)).toBeUndefined()
  })

  it("keeps the flow after emailTaken, so the same code works once the address is free", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { email: NEW })
    expect(
      await errorCodeOf(
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      )
    ).toBe("email_address_already_used")

    await server.db.delete({
      table: "users",
      where: { email: { eq: NEW } }
    })
    const retried = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code }
    )

    expect(retried.status).toBe(200)
    expect(server.db.users()[0]?.email).toBe(NEW)
    expect(flows(server)).toEqual([])
  })

  it("keeps the flow after emailTaken, so it can be cancelled", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    await insertUser(server.db, { email: NEW })
    expect(
      await errorCodeOf(
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      )
    ).toBe("email_address_already_used")

    const cancelled = await step(server, token, "cancel_email_address_update")

    expect(cancelled.status).toBe(200)
    expect(flows(server)).toEqual([])
    expect(server.db.users()[0]?.email).toBe(OLD)
  })

  it("answers emailTaken when another account wins the address mid-update", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)

    beforeWrite(server.db, async (write) => {
      if (
        "update" in write &&
        write.update.table === "users" &&
        "email" in write.update.values
      ) {
        await insertUser(server.db, { email: NEW })
      }
    })

    const response = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code }
    )
    expect(response.status).toBe(409)
    expect(await errorCodeOf(response)).toBe("email_address_already_used")
    expect(server.db.users()[0]?.email).toBe(OLD)
    expect(flows(server)).toMatchObject([{ identityVerified: false }])
  })

  it("limits guesses per new address, five then 429", async () => {
    const { server, token } = await verifiedUpdate({
      rateLimit: { storage: "database" }
    })
    await setNew(server, token)

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const wrong = await step(
        server,
        token,
        "verify_email_address_update_new_email_address_verification_code",
        { code: "WRONG234" }
      )
      expect(wrong.status).toBe(401)
      expect(await errorCodeOf(wrong)).toBe("incorrect_verification_code")
    }
    const limited = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      {
        code: lastCode(server)
      }
    )
    expect(limited.status).toBe(429)
    expect(server.db.users()[0]?.email).toBe(OLD)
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
      statuses.push(
        (
          await step(
            server,
            token,
            "send_email_address_update_new_email_address_verification_code"
          )
        ).status
      )
    }

    expect(statuses).toEqual([200, 200, 200, 200, 200, 429])
    expect(server.db.rows("rateLimits").map((row) => row.key)).toContain(
      `send:${NEW}`
    )
  })

  it("needs the update's own token: another flow's will not do", async () => {
    const server = await createTestServer()
    const { token } = await signInWithCode(server, OLD)
    const bearer = { "x-auth-transport": "bearer" }
    const started = await server.auth.handler(
      action("start_email_address_update", {}, { token, headers: bearer })
    )
    const tokens = await valuesOf<Record<string, string>>(started)
    await server.auth.handler(
      action(
        "issue_identity_verification_email_code",
        {
          identityVerificationSessionToken:
            tokens.identityVerificationSessionToken
        },
        { token, headers: bearer }
      )
    )
    await server.auth.handler(
      action(
        "verify_identity_verification_email_code",
        {
          code: lastCode(server),
          identityVerificationSessionToken:
            tokens.identityVerificationSessionToken
        },
        { token, headers: bearer }
      )
    )
    const set = (emailUpdateSessionToken: string | undefined) =>
      server.auth.handler(
        action(
          "set_email_address_update_new_email_address",
          { newEmail: NEW, emailUpdateSessionToken },
          { token, headers: bearer }
        )
      )

    for (const wrong of [
      undefined,
      "made-up",
      tokens.identityVerificationSessionToken
    ]) {
      const response = await set(wrong)
      expect(response.status).toBe(401)
      expect(await errorCodeOf(response)).toBe(
        "invalid_email_address_update_session_token"
      )
    }
    expect((await set(tokens.emailUpdateSessionToken)).status).toBe(200)
  })

  it("binds the update to the session that started it", async () => {
    const { server, token } = await verifiedUpdate()
    const other = await signInAgain(server, OLD)

    const elsewhere = await setNew(server, other.token)

    expect(elsewhere.status).toBe(403)
    expect(await errorCodeOf(elsewhere)).toBe("session_mismatch")
    expect(flows(server)).toHaveLength(1)
    expect((await setNew(server, token)).status).toBe(200)
  })

  it("never spends a sign-in code as an email change", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    await server.auth.handler(action("start_email_code_signin", { email: NEW }))

    const crossed = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      {
        code: lastCode(server)
      }
    )
    expect(crossed.status).toBe(401)
    expect(server.db.users()[0]?.email).toBe(OLD)
  })

  it("moves the address once: a second verify finds nothing", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    expect(
      (
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      ).status
    ).toBe(200)

    const again = await server.auth.handler(
      action(
        "verify_email_address_update_new_email_address_verification_code",
        { code },
        { token, cookies: { [UPDATE_COOKIE]: "gone.gone" } }
      )
    )

    expect(again.status).toBe(401)
    expect(await errorCodeOf(again)).toBe(
      "invalid_email_address_update_session_token"
    )
    expect(server.sentEmailChanges).toHaveLength(1)
  })

  it("lets exactly one of several concurrent verifies succeed", async () => {
    const { server, token } = await verifiedUpdate({
      rateLimit: { guesses: { capacity: 100, refill: "1m" } }
    })
    await setNew(server, token)
    const code = lastCode(server)

    const responses = await Promise.all(
      Array.from({ length: 6 }, () =>
        step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      )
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
        action(
          "start_account_deletion",
          {},
          { token: other.token, headers: bearer }
        )
      )
      const { identityVerificationSessionToken } = await valuesOf<{
        identityVerificationSessionToken: string
      }>(deletion)
      await server.auth.handler(
        action(
          "issue_identity_verification_email_code",
          { identityVerificationSessionToken },
          { token: other.token, headers: bearer }
        )
      )
      const identityCode = lastCode(server)
      const signIn = await server.auth.handler(
        action("start_email_code_signin", { email: OLD }, { headers: bearer })
      )
      const { signInSessionToken } = await valuesOf<{
        signInSessionToken: string
      }>(signIn)
      const signInCode = lastCode(server)
      const stranger = await insertFlow(server.db, {
        userId: "someone-else",
        verifyingAction: "email_code_signin",
        email: OLD,
        codeHash: "hash",
        codeSalt: "salt"
      })
      await setNew(server, token)

      const identityRow = required(
        flows(server).find((flow) => flow.verifyingActionId),
        "identity check"
      )
      const codes = () =>
        flows(server)
          .filter((flow) => flow.userId === user.id)
          .map((flow) => [flow.verifyingAction, flow.codeHash])
      let beforeMove: ReturnType<typeof codes> | undefined
      beforeWrite(server.db, async (write) => {
        if (
          "update" in write &&
          write.update.table === "users" &&
          !beforeMove
        ) {
          beforeMove = codes()
          await insertFlow(server.db, {
            userId: user.id,
            verifyingAction: "email_code_signin",
            email: OLD,
            codeHash: "late",
            codeSalt: "salt"
          })
          await server.db.update({
            table: "verifications",
            where: { id: { eq: identityRow.id } },
            values: { codeHash: "late", codeSalt: "salt" }
          })
        }
      })
      const moved = await step(
        server,
        token,
        "verify_email_address_update_new_email_address_verification_code",
        {
          code: lastCode(server)
        }
      )
      expect(moved.status).toBe(200)
      expect(beforeMove).toEqual(atMove)

      const staleSignIn = await server.auth.handler(
        action("verify_email_code_signin_email_code", {
          code: signInCode,
          signInSessionToken
        })
      )
      expect(staleSignIn.status).toBe(401)
      const staleIdentity = await server.auth.handler(
        action(
          "verify_identity_verification_email_code",
          { code: identityCode, identityVerificationSessionToken },
          { token: other.token, headers: bearer }
        )
      )
      expect(staleIdentity.status).toBe(409)
      expect(await errorCodeOf(staleIdentity)).toBe("email_code_not_issued")

      expect(
        flows(server).map((flow) => [
          flow.userId,
          flow.verifyingAction,
          flow.codeHash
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
        raced = (
          await step(
            server,
            token,
            "send_email_address_update_new_email_address_verification_code"
          )
        ).status
      }
      return update(query)
    })
    const response = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code: stale }
    )

    expect(raced).toBe(200)
    expect(response.status).toBe(409)
    expect(await errorCodeOf(response)).toBe("conflict")
    expect(server.db.users()[0]?.email).toBe(OLD)
    const fresh = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      {
        code: lastCode(server)
      }
    )
    expect(fresh.status).toBe(200)
  })

  it("delivers no sign-in code to an address the account left mid-send", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)
    const bearer = { "x-auth-transport": "bearer" }
    const send = async (email: string) => {
      const response = await server.auth.handler(
        action("start_email_code_signin", { email }, { headers: bearer })
      )
      const body = await valuesOf<{ signInSessionToken: string }>(response)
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
          moved = (
            await step(
              server,
              token,
              "verify_email_address_update_new_email_address_verification_code",
              { code }
            )
          ).status
        }
        return rows
      })
    const raced = await send(OLD)
    racing.mockRestore()

    expect(moved).toBe(200)
    expect(server.db.users()[0]?.email).toBe(NEW)
    expect(lastCode(server)).toBe(code)
    expect(flows(server)).toEqual([])
    const normal = await send(NEW)
    expect(raced.shape).toEqual(normal.shape)
    const stale = await server.auth.handler(
      action("verify_email_code_signin_email_code", {
        code,
        signInSessionToken: raced.token
      })
    )
    expect(stale.status).toBe(401)
    expect(await errorCodeOf(stale)).toBe(
      "invalid_email_code_signin_session_token"
    )
  })

  it("delivers no identity code to an address the account left mid-send", async () => {
    const { server, token } = await verifiedUpdate()
    const other = await signInAgain(server, OLD)
    const bearer = { "x-auth-transport": "bearer" }
    const deletion = await server.auth.handler(
      action(
        "start_account_deletion",
        {},
        { token: other.token, headers: bearer }
      )
    )
    const { identityVerificationSessionToken } = await valuesOf<{
      identityVerificationSessionToken: string
    }>(deletion)
    const sendIdentityCode = () =>
      server.auth.handler(
        action(
          "issue_identity_verification_email_code",
          { identityVerificationSessionToken },
          { token: other.token, headers: bearer }
        )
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
          "codeHash" in query.values
        ) {
          moved = 0
          moved = (
            await step(
              server,
              token,
              "verify_email_address_update_new_email_address_verification_code",
              { code }
            )
          ).status
        }
        return update(query)
      })
    const raced = await sendIdentityCode()
    racing.mockRestore()

    expect(moved).toBe(200)
    expect(raced.status).toBe(401)
    expect(await errorCodeOf(raced)).toBe(
      "invalid_identity_verification_session_token"
    )
    expect(lastCode(server)).toBe(code)
    expect(flows(server).map((flow) => flow.codeHash)).toEqual([null, null])

    expect((await sendIdentityCode()).status).toBe(200)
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
    const late = await step(
      server,
      token,
      "verify_email_address_update_new_email_address_verification_code",
      { code }
    )
    expect(late.status).toBe(401)
    expect(await errorCodeOf(late)).toBe(
      "invalid_email_address_update_session_token"
    )
    expect(server.db.users()[0]?.email).toBe(OLD)

    await age(HOUR - 60_000)
    expect(
      (
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code }
        )
      ).status
    ).toBe(200)
  })

  it("cancels by deleting the update, new address and code with it", async () => {
    const { server, token } = await verifiedUpdate()
    await setNew(server, token)
    const code = lastCode(server)

    const cancelled = await step(server, token, "cancel_email_address_update")

    expect(cancelled.status).toBe(200)
    expect(flows(server)).toEqual([])
    const spent = await server.auth.handler(
      action(
        "verify_email_address_update_new_email_address_verification_code",
        { code },
        { token, cookies: { [UPDATE_COOKIE]: "gone.gone" } }
      )
    )
    expect(spent.status).toBe(401)
    expect(server.db.users()[0]?.email).toBe(OLD)
  })

  it("does not roll the new address back when delivery fails", async () => {
    let failing = false
    const sentCodes: CapturedCode[] = []
    const server = {
      ...(await createTestServer({
        email: {
          sendCode: ({ email, code, locale, purpose, headers }) => {
            if (failing) throw new Error("mail is down")
            sentCodes.push({
              channel: "email",
              destination: email,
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
    await startVerifiedAction(server, token, "start_email_address_update")
    failing = true

    const failed = await setNew(server, token)
    failing = false

    expect(failed.status).toBe(500)
    expect(flows(server)[0]?.email).toBe(NEW)
    expect(
      (
        await step(
          server,
          token,
          "send_email_address_update_new_email_address_verification_code"
        )
      ).status
    ).toBe(200)
    expect(sentCodes.at(-1)?.destination).toBe(NEW)
    expect(
      (
        await step(
          server,
          token,
          "verify_email_address_update_new_email_address_verification_code",
          { code: lastCode(server) }
        )
      ).status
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
    const call = (name: string, values?: Record<string, unknown>) =>
      server.auth.handler(action(name, values, { token }))

    const early = await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+1 (555) 010-0100"
    })
    expect(early.status).toBe(401)
    await startVerifiedAction(server, token, "start_phone_number_update")

    for (const unset of [
      await call("send_phone_number_update_new_phone_number_verification_code"),
      await call(
        "verify_phone_number_update_new_phone_number_verification_code",
        { code: "AAAAAAAA" }
      )
    ]) {
      expect(unset.status).toBe(409)
      expect(await errorCodeOf(unset)).toBe("new_phone_number_not_set")
    }

    const taken = await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+1 (555) 010-0199"
    })
    expect(taken.status).toBe(409)
    expect(await errorCodeOf(taken)).toBe("phone_number_taken")

    const set = await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+1 (555) 010-0100"
    })
    expect(set.status).toBe(200)
    expect(texts[0]?.destination).toBe("+15550100100")
    expect(texts[0]?.purpose).toBe("phoneChange")
    expect(flows(server)[0]).toMatchObject({
      verifyingAction: "phone_number_update",
      userId: user.id,
      phoneNumber: "+15550100100",
      email: null
    })
    expect(flows(server)[0]?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(flows(server)[0]?.codeSalt).toMatch(/^[0-9a-f]{64}$/)

    const again = await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+15550100111"
    })
    expect(again.status).toBe(409)
    expect(await errorCodeOf(again)).toBe("new_phone_number_already_set")

    const wrong = await call(
      "verify_phone_number_update_new_phone_number_verification_code",
      { code: "WRONG234" }
    )
    expect(wrong.status).toBe(401)

    expect(
      (
        await call(
          "send_phone_number_update_new_phone_number_verification_code"
        )
      ).status
    ).toBe(200)
    const done = await call(
      "verify_phone_number_update_new_phone_number_verification_code",
      {
        code: required(texts.at(-1), "text").code
      }
    )
    expect(done.status).toBe(200)
    expect(server.db.users()[0]?.phoneNumber).toBe("+15550100100")
    expect(server.db.users()[0]?.email).toBe(OLD)
    expect(told).toEqual([])
    expect(readSetCookies(done).has("__Host-auth-ts.phone-number-update")).toBe(
      false
    )
    expect(flows(server)).toEqual([])
  })

  it("keeps the flow after phone_number_taken, to retry or cancel", async () => {
    const texts: { phoneNumber: string; code: string }[] = []
    const server = await createTestServer({
      sms: { sendCode: (context) => void texts.push(context) }
    })
    const { token } = await signInWithCode(server, OLD)
    const call = (name: string, values?: Record<string, unknown>) =>
      server.auth.handler(action(name, values, { token }))
    await startVerifiedAction(server, token, "start_phone_number_update")
    await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+15550100100"
    })
    const { code } = required(texts.at(-1), "text")
    await insertUser(server.db, { phoneNumber: "+15550100100" })

    const taken = await call(
      "verify_phone_number_update_new_phone_number_verification_code",
      { code }
    )
    expect(taken.status).toBe(409)
    expect(await errorCodeOf(taken)).toBe("phone_number_taken")
    expect(flows(server)).toHaveLength(1)

    await server.db.delete({
      table: "users",
      where: { phoneNumber: { eq: "+15550100100" } }
    })
    await insertUser(server.db, { phoneNumber: "+15550100100" })
    expect(
      await errorCodeOf(
        await call(
          "verify_phone_number_update_new_phone_number_verification_code",
          { code }
        )
      )
    ).toBe("phone_number_taken")
    expect((await call("cancel_phone_number_update")).status).toBe(200)
    expect(flows(server)).toEqual([])

    await startVerifiedAction(server, token, "start_phone_number_update")
    await call("set_phone_number_update_new_phone_number", {
      newPhoneNumber: "+15550100111"
    })
    const next = required(texts.at(-1), "text").code
    await insertUser(server.db, { phoneNumber: "+15550100111" })
    expect(
      await errorCodeOf(
        await call(
          "verify_phone_number_update_new_phone_number_verification_code",
          { code: next }
        )
      )
    ).toBe("phone_number_taken")
    await server.db.delete({
      table: "users",
      where: { phoneNumber: { eq: "+15550100111" } }
    })
    expect(
      (
        await call(
          "verify_phone_number_update_new_phone_number_verification_code",
          { code: next }
        )
      ).status
    ).toBe(200)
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
        action(
          "start_phone_code_signin",
          { phoneNumber: "+15550100100" },
          { headers: { "x-auth-transport": "bearer" } }
        )
      )
    await send()
    const signedIn = await server.auth.handler(
      action("verify_phone_code_signin_phone_code", {
        code: required(texts[0], "text").code,
        signInSessionToken: required(server.db.rows("verifications")[0], "flow")
          .id
      })
    )
    expect(signedIn.status).toBe(401)
    await server.auth.handler(
      action("start_phone_code_signin", { phoneNumber: "+15550100100" })
    )
    const browser = await server.auth.handler(
      action("verify_phone_code_signin_phone_code", {
        code: required(texts.at(-1), "text").code
      })
    )
    const { token } = await valuesOf<{ token: string }>(browser)
    const stale = await valuesOf<{ signInSessionToken: string }>(await send())
    const staleCode = required(texts.at(-1), "text").code

    await server.auth.handler(
      action("start_phone_number_update", {}, { token })
    )
    await server.auth.handler(
      action("issue_identity_verification_phone_code", {}, { token })
    )
    await server.auth.handler(
      action(
        "verify_identity_verification_phone_code",
        { code: required(texts.at(-1), "text").code },
        { token }
      )
    )
    await server.auth.handler(
      action(
        "set_phone_number_update_new_phone_number",
        { newPhoneNumber: "+15550100111" },
        { token }
      )
    )
    const moved = await server.auth.handler(
      action(
        "verify_phone_number_update_new_phone_number_verification_code",
        { code: required(texts.at(-1), "text").code },
        { token }
      )
    )
    expect(moved.status).toBe(200)
    expect(told[0]?.phoneNumber).toBe("+15550100100")

    const spent = await server.auth.handler(
      action("verify_phone_code_signin_phone_code", {
        code: staleCode,
        ...stale
      })
    )
    expect(spent.status).toBe(401)
  })
})
