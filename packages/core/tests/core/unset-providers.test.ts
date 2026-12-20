import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createAuth } from "../../src/core/create-auth"
import { AuthConfigError } from "../../src/http/auth-config-error"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { buildOpenAPIDocument } from "../../src/openapi/build-document"
import { generateTestKeys } from "../helpers/generate-test-keys"

const keys = await generateTestKeys()
let previousSecret: string | undefined

beforeEach(() => {
  previousSecret = process.env.AUTH_SECRET
  delete process.env.AUTH_SECRET
})

afterEach(() => {
  if (previousSecret === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = previousSecret
})

const unset = { github: undefined, google: null as never }

describe("providers left unset", () => {
  it("do not count as a sign-in method", () => {
    const construct = () =>
      createAuth({
        database: createMemoryDatabase(),
        jwt: { privateKey: keys.privateKeyPem },
        providers: unset
      })

    expect(construct).toThrow(AuthConfigError)
    expect(construct).toThrow(/No sign-in method configured/)
  })

  it("do not require AUTH_SECRET, and expose no provider routes", () => {
    const auth = createAuth({
      database: createMemoryDatabase(),
      email: { sendCode: () => {} },
      jwt: { privateKey: keys.privateKeyPem },
      providers: unset
    })

    expect(auth.config.providers).toEqual({})
    const document = buildOpenAPIDocument(auth.config)
    expect(document.paths).not.toHaveProperty("/sign-in/provider/{provider}")
  })

  it("leave the configured ones in place", () => {
    const auth = createAuth({
      database: createMemoryDatabase(),
      jwt: { privateKey: keys.privateKeyPem },
      secret: "auth-ts-test-secret-0123456789abcdefghij",
      providers: {
        github: undefined,
        google: { clientId: "client-id", clientSecret: "client-secret" }
      }
    })

    expect(Object.keys(auth.config.providers)).toEqual(["google"])
  })
})
