import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AdditionalFieldsSchema } from "../../src/core/auth-database"
import type { AuthOptions } from "../../src/core/auth-options"
import { createAuth } from "../../src/core/create-auth"
import { AuthConfigError } from "../../src/http/auth-config-error"
import { hasBuiltinArgon2id } from "../../src/lib/hash"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { generateTestKeys } from "../helpers/generate-test-keys"
import { standInArgon2id } from "../helpers/stand-in-argon2id"

const keys = await generateTestKeys("RS256")
const SECRET = "auth-ts-test-secret-0123456789abcdefghij"

/** The variables `createAuth` falls back to when an option is missing. */
const SECRET_ENVIRONMENT_KEYS = ["JWT_PRIVATE_KEY", "AUTH_SECRET"] as const

/**
 * Runs every test against a known-empty environment, and hands the real one back
 * afterwards.
 *
 * Half this file asserts that construction *fails* when the key is missing, and
 * a developer working on an auth library is exactly the person likely to have
 * `JWT_PRIVATE_KEY` exported in their shell — which would satisfy the fallback
 * and turn those tests green for the wrong reason.
 */
beforeEach(() => {
  for (const key of SECRET_ENVIRONMENT_KEYS) {
    previousEnvironment[key] = process.env[key]
    // `delete`, never `= undefined`: Node coerces an assigned value to a string,
    // so the variable would survive as the literal "undefined" and read back as
    // a perfectly usable secret.
    delete process.env[key]
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const key of SECRET_ENVIRONMENT_KEYS) {
    const previous = previousEnvironment[key]
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
  }
})

const previousEnvironment: Record<string, string | undefined> = {}
const baseOptions = () => ({
  database: createMemoryDatabase(),
  email: { sendCode: () => {} },
  jwt: { privateKey: keys.privateKeyPem }
})

describe("construction failures", () => {
  it("throws when no sign-in method is configured", () => {
    const { email: _email, ...withoutMethod } = baseOptions()

    expect(() => createAuth(withoutMethod)).toThrow(AuthConfigError)
    expect(() => createAuth(withoutMethod)).toThrow(
      /at least one of: email, sms, guest/
    )
  })

  it("names the missing environment variable for the signing key", () => {
    const { jwt: _jwt, ...withoutKey } = baseOptions()

    expect(() => createAuth(withoutKey)).toThrow(/JWT_PRIVATE_KEY/)
  })

  it("refuses jwks.json that is not a parsed key set", () => {
    for (const json of ['{"keys":[]}', "./public/jwks.json", { kid: "k1" }]) {
      expect(() => createAuth({ ...baseOptions(), jwks: { json } })).toThrow(
        /jwks\.json must be the parsed key set/
      )
    }
    expect(() =>
      createAuth({ ...baseOptions(), jwks: { json: { keys: [] } } })
    ).not.toThrow()
    expect(() =>
      createAuth({
        ...baseOptions(),
        jwks: { url: "https://app.example.com/jwks.json" }
      })
    ).not.toThrow()
  })

  it("refuses jwks.json holding a private key, which /jwks would publish", () => {
    const publicKey = { kty: "RSA", kid: "k1", n: "AQAB", e: "AQAB" }
    for (const member of ["d", "p", "q", "dp", "dq", "qi", "oth", "k"]) {
      expect(
        () =>
          createAuth({
            ...baseOptions(),
            jwks: {
              json: { keys: [publicKey, { ...publicKey, [member]: "x" }] }
            }
          }),
        member
      ).toThrow(AuthConfigError)
      expect(
        () =>
          createAuth({
            ...baseOptions(),
            jwks: { json: { keys: [{ ...publicKey, [member]: "x" }] } }
          }),
        member
      ).toThrow(/jwks\.json must hold public keys only/)
    }
    expect(() =>
      createAuth({ ...baseOptions(), jwks: { json: { keys: [publicKey] } } })
    ).not.toThrow()
  })

  it("leaves baseURL unset, providers or not, and reads no environment variable", () => {
    process.env.AUTH_BASE_URL = "https://from-the-environment.example.com"
    try {
      const { config } = createAuth({
        ...baseOptions(),
        secret: SECRET,
        providers: { github: { clientId: "id", clientSecret: "secret" } }
      })

      // Absent, not defaulted: the origin is derived per request instead, and
      // no environment variable stands behind the option.
      expect(config.baseURL).toBeUndefined()
      expect(config.issuer).toBeUndefined()
    } finally {
      delete process.env.AUTH_BASE_URL
    }
  })

  it("requires AUTH_SECRET only when a provider is configured", () => {
    const providers = { github: { clientId: "id", clientSecret: "secret" } }

    expect(createAuth(baseOptions()).config.secret).toBeUndefined()
    expect(() => createAuth({ ...baseOptions(), providers })).toThrow(
      AuthConfigError
    )
    expect(() => createAuth({ ...baseOptions(), providers })).toThrow(
      /AUTH_SECRET.*npx @auth-ts\/cli keygen/
    )
    expect(() =>
      createAuth({ ...baseOptions(), providers, secret: "too-short" })
    ).toThrow(/AUTH_SECRET must be at least 32 characters/)
    expect(
      createAuth({ ...baseOptions(), providers, secret: SECRET }).config.secret
    ).toBe(SECRET)
  })

  it("reads the secret from the environment when not supplied", () => {
    process.env.AUTH_SECRET = SECRET

    expect(
      createAuth({
        ...baseOptions(),
        providers: { github: { clientId: "id", clientSecret: "secret" } }
      }).config.secret
    ).toBe(SECRET)
  })

  it("refuses a provider whose credentials are missing or empty", () => {
    // `process.env.GITHUB_CLIENT_ID as string` is the documented pattern, and
    // an unset variable makes that undefined with no help from the types.
    for (const credentials of [
      { clientId: undefined, clientSecret: "secret" },
      { clientId: "", clientSecret: "secret" },
      { clientId: "id", clientSecret: undefined },
      { clientId: "id", clientSecret: "" },
      { clientId: 42, clientSecret: "secret" }
    ]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          baseURL: "https://app.example.com",
          providers: {
            github: credentials as unknown as {
              clientId: string
              clientSecret: string
            }
          }
        })
      ).toThrow(/providers\.github\.client(Id|Secret) is missing or empty/)
    }
  })

  it("refuses a provider named password", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        secret: SECRET,
        providers: {
          password: { clientId: "id", clientSecret: "secret" }
        } as AuthOptions["providers"]
      })
    ).toThrow(/providers\.password is reserved/)
  })

  it("rejects password without email", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        email: undefined,
        guest: true,
        password: true
      })
    ).toThrow(/password needs email/)
  })

  it("hashes with scrypt at cost 12 by default", () => {
    for (const hash of [undefined, {}, { algorithm: "scrypt" } as const]) {
      expect(
        createAuth({ ...baseOptions(), ...(hash ? { hash } : {}) }).config.hash
      ).toEqual({ algorithm: "scrypt", cost: 12 })
    }
  })

  it("rejects a hash cost below the default, above 20 or fractional", () => {
    for (const cost of [11, 21, 12.5, Number.NaN]) {
      expect(() => createAuth({ ...baseOptions(), hash: { cost } })).toThrow(
        /hash\.cost must be an integer from 12 to 20/
      )
    }
    for (const cost of [12, 20]) {
      expect(
        createAuth({ ...baseOptions(), hash: { cost } }).config.hash
      ).toEqual({ algorithm: "scrypt", cost })
    }
  })

  it("rejects a hash algorithm it does not have", () => {
    for (const algorithm of ["bcrypt", "argon2i", "Argon2id", ""]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { algorithm } as AuthOptions["hash"]
        })
      ).toThrow(/hash\.algorithm must be "scrypt" or "argon2id"/)
    }
  })

  it("rejects a hash setting that belongs to the other algorithm", () => {
    for (const hash of [
      { memory: 16384 },
      { passes: 3 },
      { algorithm: "scrypt", memory: 16384, passes: 3 } as const,
      { cost: 12, memory: 16384 }
    ]) {
      expect(() => createAuth({ ...baseOptions(), hash })).toThrow(
        /hash\.memory and hash\.passes belong to argon2id/
      )
    }
    for (const cost of [12, 14]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { algorithm: "argon2id", cost, argon2id: standInArgon2id }
        })
      ).toThrow(/hash\.cost belongs to scrypt/)
    }
  })

  it("rejects argon2id memory below 16 MiB, above 1 GiB or fractional", () => {
    for (const memory of [16383, 1048577, 16384.5, Number.NaN, 0]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { algorithm: "argon2id", memory, argon2id: standInArgon2id }
        })
      ).toThrow(/hash\.memory must be an integer from 16384 to 1048576/)
    }
  })

  it("rejects argon2id passes below 3, above 10 or fractional", () => {
    for (const passes of [2, 11, 3.5, Number.NaN, 0]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { algorithm: "argon2id", passes, argon2id: standInArgon2id }
        })
      ).toThrow(/hash\.passes must be an integer from 3 to 10/)
    }
  })

  it("hashes with argon2id at 16 MiB and 3 passes by default, up to the bounds", () => {
    const argon2id = standInArgon2id

    expect(
      createAuth({
        ...baseOptions(),
        hash: { algorithm: "argon2id", argon2id }
      }).config.hash
    ).toEqual({ algorithm: "argon2id", memory: 16384, passes: 3, argon2id })
    expect(
      createAuth({
        ...baseOptions(),
        hash: { algorithm: "argon2id", memory: 1048576, passes: 10, argon2id }
      }).config.hash
    ).toEqual({ algorithm: "argon2id", memory: 1048576, passes: 10, argon2id })
  })

  it("keeps hash.argon2id beside scrypt", () => {
    expect(
      createAuth({
        ...baseOptions(),
        hash: { cost: 13, argon2id: standInArgon2id }
      }).config.hash
    ).toEqual({ algorithm: "scrypt", cost: 13, argon2id: standInArgon2id })
  })

  it("rejects hash.argon2id that is not a function", () => {
    for (const argon2id of ["argon2id", {}, true, null]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { argon2id } as unknown as AuthOptions["hash"]
        })
      ).toThrow(/hash\.argon2id must be a function/)
    }
  })

  it("rejects argon2id where the runtime has none and no function is given", () => {
    const argon2id = () =>
      createAuth({ ...baseOptions(), hash: { algorithm: "argon2id" } })

    for (const crypto of [
      {},
      {
        argon2Sync: () => {
          throw new Error("ERR_CRYPTO_ARGON2_NOT_SUPPORTED")
        }
      }
    ]) {
      vi.spyOn(process, "getBuiltinModule").mockReturnValue(crypto)

      expect(argon2id).toThrow(AuthConfigError)
      expect(argon2id).toThrow(/no built-in Argon2id\. Set hash\.argon2id/)
      expect(() =>
        createAuth({
          ...baseOptions(),
          hash: { algorithm: "argon2id", argon2id: standInArgon2id }
        })
      ).not.toThrow()
      expect(() => createAuth(baseOptions())).not.toThrow()
    }
  })

  it("never looks for the built-in when a function is given, or for scrypt", () => {
    const getBuiltinModule = vi.spyOn(process, "getBuiltinModule")

    createAuth({
      ...baseOptions(),
      hash: { algorithm: "argon2id", argon2id: standInArgon2id }
    })
    createAuth({ ...baseOptions(), hash: { cost: 13 } })
    expect(getBuiltinModule).not.toHaveBeenCalled()
  })

  it.runIf(hasBuiltinArgon2id())(
    "takes argon2id with no function on a runtime that has it",
    () => {
      expect(
        createAuth({ ...baseOptions(), hash: { algorithm: "argon2id" } }).config
          .hash
      ).toEqual({ algorithm: "argon2id", memory: 16384, passes: 3 })
    }
  )

  it("rejects a reserved key declared as an additional field", () => {
    for (const reserved of [
      "emailAddress",
      "type",
      "id",
      "name",
      "image",
      "primaryUserId",
      "phoneNumber"
    ]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          user: {
            additionalFields: { [reserved]: "string" } as AdditionalFieldsSchema
          }
        })
      ).toThrow(/core owns that field/)
    }
  })

  it("allows locale as an additional field, since core stores no locale", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        user: { additionalFields: { locale: "string" } }
      })
    ).not.toThrow()
  })

  it("rejects an invalid rate-limit window at construction, not on the first request", () => {
    // Regression: windows skipped the duration check every other option gets,
    // so a typo was accepted here and threw inside the limiter at request time.
    // "1 month" rather than "10 minutes": plurals and spaces are valid in the
    // duration grammar, and months are the one unit it deliberately refuses.
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { sends: { capacity: 30, refill: "1 month" } }
      })
    ).toThrow(/rateLimit.sends.refill/)
  })

  it("rejects a token or session lifetime under one second, which rounds to zero", () => {
    // `exp` and `Max-Age` are whole seconds, rounded down: a sub-second TTL
    // mints tokens with `exp === iat` and cookies the browser drops on arrival.
    for (const ttl of ["0s", "0.5s"]) {
      expect(() =>
        createAuth({
          ...baseOptions(),
          jwt: { ...baseOptions().jwt, ttl }
        })
      ).toThrow(/jwt\.ttl: must be at least one second/)
      expect(() => createAuth({ ...baseOptions(), session: { ttl } })).toThrow(
        /session\.ttl: must be at least one second/
      )
    }
    // One whole second is the floor, not a mistake.
    expect(() =>
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, ttl: "1s" },
        session: { ttl: "1s" }
      })
    ).not.toThrow()
  })

  it("rejects a negative duration, which parses but expires everything at birth", () => {
    // The duration grammar accepts a leading minus.
    expect(() =>
      createAuth({ ...baseOptions(), session: { ttl: "-30d" } })
    ).toThrow(/session\.ttl/)
    expect(() =>
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, ttl: "-10m" }
      })
    ).toThrow(/jwt\.ttl/)
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { sends: { capacity: 30, refill: "-10m" } }
      })
    ).toThrow(/rateLimit\.sends\.refill/)
  })

  it("rejects a duration too large for a Date, naming the option", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        session: { ttl: `1${"0".repeat(400)}d` }
      })
    ).toThrow(/session\.ttl.*out of range/)
  })

  it("rejects a zero refill, which would silently disable the limit", () => {
    // A bucket that refills in no time is always full, so zero is never a
    // setting here — only a mistake.
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { sends: { capacity: 30, refill: "0s" } }
      })
    ).toThrow(/rateLimit\.sends\.refill must be a positive duration/)
    // Sub-millisecond rounds to the same thing once added to a Date.
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { guesses: { capacity: 30, refill: "0.0001s" } }
      })
    ).toThrow(/rateLimit\.guesses\.refill must be a positive duration/)
  })

  it("defaults the verification code to eight alphanumeric symbols and bounds the length", () => {
    expect(createAuth(baseOptions()).config.verificationCode).toEqual({
      alphabet: "alphanumeric",
      length: 8
    })
    expect(
      createAuth({
        ...baseOptions(),
        verificationCode: { alphabet: "numeric", length: 8 }
      }).config.verificationCode
    ).toEqual({ alphabet: "numeric", length: 8 })

    for (const length of [5, 13, 6.5]) {
      expect(() =>
        createAuth({ ...baseOptions(), verificationCode: { length } })
      ).toThrow(/verificationCode\.length/)
    }
    expect(() =>
      createAuth({
        ...baseOptions(),
        // @ts-expect-error: the alphabet is a closed set
        verificationCode: { alphabet: "hex" }
      })
    ).toThrow(/verificationCode\.alphabet/)
  })

  it("rejects a non-positive or fractional bucket capacity", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { sends: { capacity: 0, refill: "10m" } }
      })
    ).toThrow(/rateLimit.sends.capacity/)
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { guesses: { capacity: 2.5, refill: "10m" } }
      })
    ).toThrow(/rateLimit.guesses.capacity/)
  })

  it("refuses sub, iat, and exp as configured default claims", () => {
    for (const owned of ["sub", "iat", "exp"]) {
      expect(
        () =>
          createAuth({
            ...baseOptions(),
            jwt: { ...baseOptions().jwt, claims: { [owned]: "x" } }
          }),
        owned
      ).toThrow(new RegExp(`jwt\\.claims.*"${owned}"`))
    }
    // Anything else is the consumer's to set.
    expect(
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, claims: { role: "app_user", tier: 2 } }
      }).config.jwt.claims
    ).toEqual({ role: "app_user", tier: 2 })
  })

  it("takes a claims function as-is, since construction cannot inspect it", () => {
    const claims = () => ({ role: "authenticated" })

    expect(
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, claims }
      }).config.jwt.claims
    ).toBe(claims)
  })

  it("rejects a trusted origin with no scheme, which never matches an Origin header", () => {
    expect(() =>
      createAuth({ ...baseOptions(), trustedOrigins: ["app.example.com"] })
    ).toThrow(AuthConfigError)
    expect(() =>
      createAuth({
        ...baseOptions(),
        trustedOrigins: ["https://app.example.com"]
      })
    ).not.toThrow()
  })

  it("takes an Android app's origin only in its exact form", () => {
    const android = `android:apk-key-hash:${"A".repeat(43)}`

    expect(
      createAuth({ ...baseOptions(), trustedOrigins: [android] }).config
        .trustedOrigins
    ).toEqual([android])
    for (const origin of [
      "android:apk-key-hash:",
      `${android}=`,
      "android:apk-key-hash:AA:BB:CC",
      `android:${"A".repeat(43)}`
    ]) {
      expect(
        () => createAuth({ ...baseOptions(), trustedOrigins: [origin] }),
        origin
      ).toThrow(/android:apk-key-hash:/)
    }
  })

  it("takes a passkey RP ID that is a bare lowercase domain", () => {
    const withRelyingPartyId = (relyingPartyId: string) =>
      createAuth({ ...baseOptions(), passkey: { relyingPartyId } }).config
        .passkey

    expect(createAuth(baseOptions()).config.passkey).toEqual({})
    expect(withRelyingPartyId("example.com")).toEqual({
      relyingPartyId: "example.com"
    })
    expect(withRelyingPartyId("localhost")).toEqual({
      relyingPartyId: "localhost"
    })
    for (const relyingPartyId of [
      "",
      "https://example.com",
      "example.com:8443",
      "example.com/app",
      "Example.com"
    ]) {
      expect(() => withRelyingPartyId(relyingPartyId), relyingPartyId).toThrow(
        /passkey\.relyingPartyId must be a lowercase domain/
      )
    }
  })

  it("rejects a passkey RP ID that no configured origin could use", () => {
    const withOrigins = (baseURL: string, trustedOrigins: string[] = []) =>
      createAuth({
        ...baseOptions(),
        baseURL,
        trustedOrigins,
        passkey: { relyingPartyId: "example.com" }
      })

    expect(() => withOrigins("https://api.example.org")).toThrow(
      /covers neither baseURL nor any trustedOrigins entry/
    )
    expect(() =>
      withOrigins("https://api.example.org", ["https://notexample.com"])
    ).toThrow(AuthConfigError)
    expect(() => withOrigins("https://api.example.com")).not.toThrow()
    expect(() => withOrigins("https://example.com")).not.toThrow()
    expect(() =>
      withOrigins("https://api.example.org", ["https://app.example.com"])
    ).not.toThrow()
    expect(() =>
      withOrigins("https://api.example.org", [
        `android:apk-key-hash:${"A".repeat(43)}`
      ])
    ).not.toThrow()
  })

  it("treats an explicit undefined override as absent, keeping the default", () => {
    // Regression: a spread copied `undefined` over the default, so the limiter
    // read `.max` off `undefined` and every send failed with internalError.
    const { config } = createAuth({
      ...baseOptions(),
      rateLimit: { sends: undefined }
    })

    expect(config.rateLimit).toMatchObject({
      sends: { capacity: 5, refill: "30m" }
    })
  })

  it("rejects an unparseable duration, naming the option", () => {
    expect(() =>
      createAuth({ ...baseOptions(), session: { ttl: "soon" } })
    ).toThrow(/session.ttl/)
    expect(() =>
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, ttl: "1 month" }
      })
    ).toThrow(/jwt.ttl/)
  })
})

describe("resolved defaults", () => {
  it("applies every documented default", () => {
    const { config } = createAuth(baseOptions())

    expect(config.basePath).toBe("/api/auth")
    expect(config.jwt.alg).toBe("ES256")
    expect(config.jwt.ttl).toBe("1h")
    expect(config.jwt.claims).toEqual({ role: "authenticated" })
    expect(config.session).toEqual({ ttl: "10d", sliding: true })
    expect(config.cookie.name).toBe("auth-ts.refresh")
    expect(config.cookie.path).toBe("/")
    expect(config.multiUser).toBe(false)
    expect(config.guest).toBe(false)
    expect(config.logLevel).toBe("warn")
  })

  it("leaves generateId unset by default and carries the one given", () => {
    // Unset is the common case: the row goes to the store without an id and the
    // column default fills it. Configured, core mints the id itself, so the
    // resolved config has to be carrying the exact function it was handed.
    expect(createAuth(baseOptions()).config.generateId).toBeUndefined()

    const generateId = (table: string) => `${table}_1`
    expect(createAuth({ ...baseOptions(), generateId }).config.generateId).toBe(
      generateId
    )
  })

  it("leaves aud unset unless configured, so nothing has to match by accident", () => {
    expect(createAuth(baseOptions()).config.jwt.audience).toBeUndefined()
    expect(
      createAuth({
        ...baseOptions(),
        jwt: { ...baseOptions().jwt, audience: "authenticated" }
      }).config.jwt.audience
    ).toBe("authenticated")
  })

  it("derives the issuer from baseURL and basePath", () => {
    const { config } = createAuth({
      ...baseOptions(),
      baseURL: "https://app.example.com/"
    })

    expect(config.baseURL).toBe("https://app.example.com")
    expect(config.issuer).toBe("https://app.example.com/api/auth")
  })

  it("refuses a baseURL that is not an absolute URL", () => {
    expect(() =>
      createAuth({ ...baseOptions(), baseURL: "app.example.com" })
    ).toThrow(AuthConfigError)
  })

  it("keeps the cookie path at the root whatever the mount, unless narrowed", () => {
    // The mount moves the endpoints and the OAuth callbacks; it must not move
    // the cookie out of reach of a page request, which is where the session is
    // read during server-side rendering.
    expect(
      createAuth({ ...baseOptions(), basePath: "/auth" }).config.cookie.path
    ).toBe("/")
    expect(
      createAuth({ ...baseOptions(), cookie: { path: "/api/auth" } }).config
        .cookie.path
    ).toBe("/api/auth")
  })

  it("merges partial rate limits over the defaults", () => {
    const { config } = createAuth({
      ...baseOptions(),
      rateLimit: { guesses: { capacity: 9, refill: "1h" } }
    })

    expect(config.rateLimit).toMatchObject({
      guesses: { capacity: 9, refill: "1h" },
      resetGuesses: { capacity: 5, refill: "1m" },
      sends: { capacity: 5, refill: "30m" },
      identitySends: { capacity: 5, refill: "1m" },
      requests: { capacity: 100, refill: "1s" }
    })
  })

  it("counts rate limits in memory and cleans up automatically by default", () => {
    const { config } = createAuth(baseOptions())

    expect(config.rateLimit.storage).toBe("memory")
    expect(config.rateLimit.customStorage).toBeUndefined()
    expect(config.cleanup).toBe("auto")
  })

  it("keeps the storage and custom store it is given", () => {
    const customStorage = {
      consume: async () => ({ allowed: true, retryAfter: null })
    }
    const { config } = createAuth({
      ...baseOptions(),
      cleanup: "manual",
      rateLimit: { storage: "database", customStorage }
    })

    expect(config.rateLimit).toMatchObject({
      storage: "database",
      customStorage,
      sends: { capacity: 5, refill: "30m" }
    })
    expect(config.cleanup).toBe("manual")
  })

  it("rejects an unknown storage, a store without consume, and an unknown cleanup", () => {
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { storage: "redis" as "memory" }
      })
    ).toThrow(/rateLimit\.storage/)
    expect(() =>
      createAuth({
        ...baseOptions(),
        rateLimit: { customStorage: {} as never }
      })
    ).toThrow(/rateLimit\.customStorage/)
    expect(() =>
      createAuth({ ...baseOptions(), cleanup: false as never })
    ).toThrow(/cleanup/)
  })

  it("reads the client IP from cf-connecting-ip unless another header is named", () => {
    expect(createAuth(baseOptions()).config.ipAddressHeader).toBe(
      "cf-connecting-ip"
    )
    expect(
      createAuth({ ...baseOptions(), ipAddressHeader: "X-Real-IP" }).config
        .ipAddressHeader
    ).toBe("x-real-ip")
  })

  it("reads the signing key from the environment when not supplied", () => {
    const { jwt: _jwt, ...fromEnvironment } = baseOptions()
    process.env.JWT_PRIVATE_KEY = keys.privateKeyPem

    // Cleanup belongs to afterEach, so a failure here cannot leave the variable
    // set for whatever runs next.
    expect(createAuth(fromEnvironment).config.jwt.privateKey).toBe(
      keys.privateKeyPem
    )
  })

  it("starts each test with the fallback variable genuinely absent", () => {
    // The invariant the whole file's missing-key assertions rest on. It fails
    // if the guard is removed and the developer running the suite exports the
    // variable, or if the afterEach teardown ever goes back to assigning
    // `undefined` — which Node stringifies into a perfectly usable key.
    expect("JWT_PRIVATE_KEY" in process.env).toBe(false)
  })
})
