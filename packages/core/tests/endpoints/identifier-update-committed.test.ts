import { describe, expect, it, vi } from "vitest"
import type { AuthUser } from "../../src/core/auth-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { SESSION_TRANSPORT_HEADER } from "../../src/shared/session-transport"
import { createTestServer } from "../helpers/create-test-server"
import { signInWithCode } from "../helpers/flows"
import { request } from "../helpers/request"
import { required } from "../helpers/required"

const native = { [SESSION_TRANSPORT_HEADER]: "bearer" }

const updates = {
  email: {
    kind: "emailAddress",
    route: "update-email",
    field: "newEmailAddress",
    set: "set-new-email-address",
    tokenField: "emailAddressUpdateSessionToken",
    previous: "ada@example.com",
    next: "ada@lovelace.example"
  },
  phone: {
    kind: "phoneNumber",
    route: "update-phone",
    field: "newPhoneNumber",
    set: "set-new-phone-number",
    tokenField: "phoneNumberUpdateSessionToken",
    previous: "+15550100100",
    next: "+15550100111"
  }
} as const

const afterCommit = {
  "deleting the finished update": {
    method: "delete",
    matches: (where: Record<string, unknown>) => "id" in where
  },
  "stopping codes issued meanwhile": {
    method: "update",
    matches: (where: Record<string, unknown>) => "userId" in where
  }
} as const

describe.each(Object.values(updates))("a $kind update", (spec) => {
  async function committedUpdate(
    step: keyof typeof afterCommit,
    transaction: boolean
  ) {
    const codes: string[] = []
    const told: string[] = []
    const server = await createTestServer({
      database: createMemoryDatabase({ transaction }),
      sms: {
        sendCode: ({ code }) => void codes.push(code),
        sendPhoneNumberChangedNotification: ({ phoneNumber }) =>
          void told.push(phoneNumber)
      }
    })
    const lastCode = () =>
      spec.kind === "phoneNumber"
        ? required(codes.at(-1), "text")
        : required(server.sentCodes.at(-1), "code").code
    const { user, token } = await signInWithCode(server)
    const call = (path: string, body: Record<string, unknown> = {}) =>
      server.auth.handler(
        request("POST", `/api/auth${path}`, { token, headers: native, body })
      )
    if (spec.kind === "phoneNumber") {
      await server.db.update({
        table: "users",
        where: { id: { eq: user.id } },
        values: { phoneNumber: spec.previous }
      })
    }

    const started = (await (
      await call(`/user/${spec.route}/start`)
    ).json()) as Record<string, string>
    const flowToken = required(started[spec.tokenField], "flow token")
    const identity = {
      identityVerificationSessionToken: started.identityVerificationSessionToken
    }
    expect((await call("/user/verify/send-code", identity)).status).toBe(204)
    await call("/user/verify", {
      ...identity,
      code: required(server.sentCodes.at(-1), "identity code").code
    })
    await call(`/user/${spec.route}/${spec.set}`, {
      [spec.field]: spec.next,
      [spec.tokenField]: flowToken
    })
    const code = lastCode()

    let committed = false
    let failed = false
    let stale: { code: string; signInSessionToken: string } | undefined
    let staleIdentity: Record<string, string> | undefined
    const { method, matches } = afterCommit[step]
    const update = server.db.update.bind(server.db)
    const remove = server.db.delete.bind(server.db)
    vi.spyOn(server.db, "update").mockImplementation(async (query) => {
      if (query.table === "users" && spec.kind in query.values) {
        if (!stale) {
          const signIn = await server.auth.handler(
            request("POST", "/api/auth/sign-in/send-code", {
              body: { [spec.kind]: spec.previous },
              headers: native
            })
          )
          stale = {
            ...((await signIn.json()) as { signInSessionToken: string }),
            code: lastCode()
          }
          const deletion = (await (
            await call("/user/delete/start")
          ).json()) as Record<string, string>
          const check = {
            identityVerificationSessionToken: required(
              deletion.identityVerificationSessionToken,
              "identity token"
            )
          }
          await call("/user/verify/send-code", check)
          staleIdentity = {
            ...check,
            code: required(server.sentCodes.at(-1), "identity code").code
          }
        }
        const rows = await update(query)
        committed = true
        return rows
      }
      if (
        method === "update" &&
        committed &&
        !failed &&
        query.table === "verifications" &&
        matches(query.where)
      ) {
        failed = true
        throw new Error("database unavailable")
      }
      return update(query)
    })
    vi.spyOn(server.db, "delete").mockImplementation(async (query) => {
      if (
        method === "delete" &&
        committed &&
        !failed &&
        query.table === "verifications" &&
        matches(query.where)
      ) {
        failed = true
        throw new Error("database unavailable")
      }
      return remove(query)
    })

    const verify = () =>
      call(`/user/${spec.route}/verify`, { code, [spec.tokenField]: flowToken })

    return {
      server,
      told: () =>
        spec.kind === "phoneNumber"
          ? told
          : server.sentEmailChanges.map(({ emailAddress }) => emailAddress),
      verify,
      cancel: () =>
        call(`/user/${spec.route}/cancel`, { [spec.tokenField]: flowToken }),
      stale: () => required(stale, "stale sign-in"),
      staleIdentity: () =>
        call("/user/verify", required(staleIdentity, "stale identity code"))
    }
  }

  describe.each(Object.keys(afterCommit) as (keyof typeof afterCommit)[])(
    "without transaction, when %s fails",
    (step) => {
      it("reports the change, tells the old one, and leaves nothing usable", async () => {
        const { server, told, verify, cancel, stale } = await committedUpdate(
          step,
          false
        )

        const done = await verify()
        expect(done.status).toBe(200)
        expect(((await done.json()) as AuthUser)[spec.kind]).toBe(spec.next)
        expect(server.db.users()[0]?.[spec.kind]).toBe(spec.next)
        expect(told()).toEqual([spec.previous])
        expect(server.logCalls).toContainEqual(
          expect.objectContaining({ level: "error" })
        )

        for (const again of [await verify(), await cancel()]) {
          expect(again.status).toBe(401)
          expect(((await again.json()) as { code: string }).code).toBe(
            "invalidCode"
          )
        }

        const leftover = await server.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            body: stale(),
            headers: native
          })
        )
        expect(leftover.status).toBe(401)
      })
    }
  )

  describe.each(Object.keys(afterCommit) as (keyof typeof afterCommit)[])(
    "with transaction, when %s fails",
    (step) => {
      it("applies nothing, keeps the update open, and the retry leaves nothing usable", async () => {
        const { server, told, verify, stale, staleIdentity } =
          await committedUpdate(step, true)

        expect((await verify()).status).toBe(500)
        expect(server.db.users()[0]?.[spec.kind]).toBe(spec.previous)
        expect(told()).toEqual([])
        expect(
          server.db
            .rows("verifications")
            .find((flow) => flow.verifyingAction.endsWith("_update"))
        ).toMatchObject({ identityVerified: true, [spec.kind]: spec.next })

        const done = await verify()
        expect(done.status).toBe(200)
        expect(server.db.users()[0]?.[spec.kind]).toBe(spec.next)
        expect(told()).toEqual([spec.previous])

        const leftover = await server.auth.handler(
          request("POST", "/api/auth/sign-in/code", {
            body: stale(),
            headers: native
          })
        )
        expect(leftover.status).toBe(401)
        if (spec.kind === "emailAddress") {
          const identity = await staleIdentity()
          expect(identity.status).toBe(409)
          expect(((await identity.json()) as { code: string }).code).toBe(
            "emailCodeNotIssued"
          )
        }
      })
    }
  )
})
