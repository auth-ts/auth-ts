import { describe, expectTypeOf, it } from "vitest"
import type { AuthClient } from "../../src/client/core/create-auth-client"
import { createAuthClient } from "../../src/client/core/create-auth-client"
import type { SignInResult } from "../../src/client/methods/sign-in"
import type { AuthUser } from "../../src/core/auth-database"
import { createAuth } from "../../src/core/create-auth"
import type { PasswordRequiredResult } from "../../src/endpoints/sign-in/code"
import { createMemoryDatabase } from "../../src/lib/memory-database"

const input = { code: "ABCD2345" }
const flag = Math.random() > 0.5

describe("the client's signInWithCode", () => {
  it("returns a sign-in when passwords are off", async () => {
    expectTypeOf(
      createAuthClient().signInWithCode
    ).returns.resolves.toEqualTypeOf<SignInResult>()
    expectTypeOf(
      createAuthClient({ baseURL: "https://app.example.com" }).signInWithCode
    ).returns.resolves.toEqualTypeOf<SignInResult>()
    expectTypeOf(
      createAuthClient({ password: false }).signInWithCode
    ).returns.resolves.toEqualTypeOf<SignInResult>()
    expectTypeOf<
      AuthClient["signInWithCode"]
    >().returns.resolves.toEqualTypeOf<SignInResult>()

    const { user } = await createAuthClient().signInWithCode(input)
    expectTypeOf(user).toEqualTypeOf<AuthUser>()
  })

  it("may ask for a password when they are on", async () => {
    const client = createAuthClient({ password: true })
    expectTypeOf(client.signInWithCode).returns.resolves.toEqualTypeOf<
      SignInResult | PasswordRequiredResult
    >()
    expectTypeOf(
      createAuthClient({ password: flag }).signInWithCode
    ).returns.resolves.toEqualTypeOf<SignInResult | PasswordRequiredResult>()

    const result = await client.signInWithCode(input)
    // @ts-expect-error the sign-up may still need its password
    result.user
    if (!("passwordRequired" in result)) {
      expectTypeOf(result.user).toEqualTypeOf<AuthUser>()
    }
    expectTypeOf(
      client.signInWithPassword
    ).returns.resolves.toEqualTypeOf<SignInResult>()
  })

  it("keeps the two clients apart", () => {
    // @ts-expect-error a password client may return passwordRequired
    const plain: AuthClient = createAuthClient({ password: true })
    const either: AuthClient<boolean> = createAuthClient()
    expectTypeOf(plain).toEqualTypeOf<AuthClient>()
    expectTypeOf(either).toEqualTypeOf<AuthClient<boolean>>()
  })
})

describe("the server's signInWithCode", () => {
  it("may ask for a password, whatever the options", async () => {
    const server = createAuth({
      database: createMemoryDatabase(),
      email: { sendCode: () => {} },
      jwt: { privateKey: "unused" }
    })

    const result = await server.signInWithCode(input)
    // @ts-expect-error the sign-up may still need its password
    result.user
    if ("passwordRequired" in result) {
      expectTypeOf(result).toEqualTypeOf<PasswordRequiredResult>()
    } else {
      expectTypeOf(result.user).toEqualTypeOf<AuthUser>()
    }
  })
})
