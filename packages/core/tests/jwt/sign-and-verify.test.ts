import { generateKeyPairSync } from "node:crypto"
import {
  calculateJwkThumbprint,
  decodeJwt,
  decodeProtectedHeader,
  SignJWT
} from "jose"
import { beforeAll, describe, expect, it } from "vitest"
import { decodeToken } from "../../src/jwt/decode-token"
import type { JwtAlgorithm } from "../../src/jwt/import-signing-key"
import { importSigningKey } from "../../src/jwt/import-signing-key"
import type { SignTokenContext } from "../../src/jwt/sign-token"
import { signToken } from "../../src/jwt/sign-token"
import type { VerifyTokenContext } from "../../src/jwt/verify-token"
import {
  createVerificationKeySet,
  verifyToken
} from "../../src/jwt/verify-token"
import { generateTestKeys } from "../helpers/generate-test-keys"

let signContext: SignTokenContext
let verifyContext: VerifyTokenContext
let publicKeyPem: string

beforeAll(async () => {
  const keys = await generateTestKeys("RS256")
  publicKeyPem = keys.publicKeyPem
  const { signingKey, kid, publicJwk } = await importSigningKey(
    keys.privateKeyPem,
    "RS256"
  )

  signContext = {
    signingKey,
    algorithm: "RS256",
    kid,
    ttl: "10m",
    claims: { role: "authenticated" },
    issuer: "https://app.example.com/api/auth",
    audience: "authenticated"
  }
  verifyContext = {
    keys: createVerificationKeySet(publicJwk),
    algorithm: "RS256",
    issuer: "https://app.example.com/api/auth",
    audience: "authenticated"
  }
  // The kid is the key's own RFC 7638 thumbprint, not a configured name.
  expect(publicJwk.kid).toBe(kid)
  expect(kid).toBe(await calculateJwkThumbprint(publicJwk))
})

describe("signToken", () => {
  it("round-trips through verifyToken", async () => {
    const token = await signToken(signContext, {
      userId: "user-1",
      type: "user"
    })
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.sub).toBe("user-1")
    expect(claims?.type).toBe("user")
  })

  it("puts userId in sub and keeps role authenticated for everyone", async () => {
    const token = await signToken(signContext, {
      userId: "user-1",
      type: "admin"
    })
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.sub).toBe("user-1")
    expect(claims?.role).toBe("authenticated")
    expect(claims?.type).toBe("admin")
  })

  it("lets caller claims win over configured claims", async () => {
    const token = await signToken(signContext, {
      userId: "user-1",
      role: "service",
      tenant: "acme"
    })
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.role).toBe("service")
    expect(claims?.tenant).toBe("acme")
  })

  it("defaults iss and aud from the context", async () => {
    const token = await signToken(signContext, { userId: "user-1" })
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.iss).toBe("https://app.example.com/api/auth")
    expect(claims?.aud).toBe("authenticated")
  })

  it("lets the caller override iss and aud", async () => {
    // Widened so the `never`-free keys can be passed without a cast.
    const custom: Record<string, unknown> = {
      iss: "https://other.example",
      aud: "reporting"
    }
    const token = await signToken(signContext, custom)
    const claims = decodeJwt(token)

    expect(claims.iss).toBe("https://other.example")
    expect(claims.aud).toBe("reporting")
    // And it no longer passes this server's own verification, as it should.
    await expect(verifyToken(verifyContext, token)).resolves.toBeNull()
  })

  it("keeps iat and exp server-owned even when a widened payload carries them", async () => {
    const smuggled: Record<string, unknown> = {
      iat: 1,
      exp: 4_102_444_800 // 2100-01-01
    }
    const token = await signToken(signContext, smuggled)
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.iat).not.toBe(1)
    expect(claims?.exp).toBe((claims?.iat ?? 0) + 600)
  })

  it("keeps sub as userId's alone, dropping one smuggled through a widened payload", async () => {
    // Same hole as iat/exp, but setSubject only runs when userId is given, so
    // a stripped type was the only thing between a smuggled sub and the token.
    const smuggled: Record<string, unknown> = { sub: "someone-else" }
    expect(
      (await verifyToken(verifyContext, await signToken(signContext, smuggled)))
        ?.sub
    ).toBeUndefined()

    const overridden: Record<string, unknown> = {
      userId: "user-1",
      sub: "someone-else"
    }
    expect(
      (
        await verifyToken(
          verifyContext,
          await signToken(signContext, overridden)
        )
      )?.sub
    ).toBe("user-1")
  })

  it("never lets configured claims supply a sub either", async () => {
    // jwt.claims is refused a sub at startup; this is the last line of defence
    // for a hand-built context, where a configured sub would become the
    // subject of every token minted without a userId.
    const context = {
      ...signContext,
      claims: { role: "authenticated", sub: "other-user" }
    }
    const service = await verifyToken(
      verifyContext,
      await signToken(context, { role: "service" })
    )
    expect(service?.sub).toBeUndefined()
    expect(service?.role).toBe("service")

    const user = await verifyToken(
      verifyContext,
      await signToken(context, { userId: "user-1" })
    )
    expect(user?.sub).toBe("user-1")
  })

  it("mints a service token with no subject at all", async () => {
    const token = await signToken(signContext, { role: "service" })
    const claims = await verifyToken(verifyContext, token)

    expect(claims?.sub).toBeUndefined()
    expect(claims?.role).toBe("service")
  })

  it("carries kid in the header, which Supabase requires", async () => {
    const token = await signToken(signContext, { userId: "user-1" })
    const header = JSON.parse(atob(token.split(".")[0] ?? ""))

    expect(header.kid).toBe(signContext.kid)
    expect(header.alg).toBe("RS256")
  })

  it("emits only the expected claims", async () => {
    const token = await signToken(signContext, {
      userId: "user-1",
      type: "user"
    })
    const claims = await verifyToken(verifyContext, token)

    expect(Object.keys(claims ?? {}).sort()).toEqual([
      "aud",
      "exp",
      "iat",
      "iss",
      "role",
      "sub",
      "type"
    ])
  })
})

describe("verifyToken", () => {
  it("rejects a token signed by a different key", async () => {
    const other = await generateTestKeys("RS256")
    const otherKey = await importSigningKey(other.privateKeyPem, "RS256")

    // Claiming the published kid: the key is found, the signature fails.
    const impersonating = await signToken(
      { ...signContext, signingKey: otherKey.signingKey },
      { userId: "user-1" }
    )
    // Carrying its own kid: no published key matches at all.
    const unknown = await signToken(
      { ...signContext, signingKey: otherKey.signingKey, kid: otherKey.kid },
      { userId: "user-1" }
    )

    await expect(verifyToken(verifyContext, impersonating)).resolves.toBeNull()
    await expect(verifyToken(verifyContext, unknown)).resolves.toBeNull()
  })

  it("rejects algorithm confusion — an HS256 token keyed with the public key", async () => {
    const publicKeyBytes = new TextEncoder().encode(publicKeyPem)
    const forged = await new SignJWT({ sub: "attacker", role: "authenticated" })
      .setProtectedHeader({ alg: "HS256", kid: signContext.kid })
      .setIssuedAt()
      .setExpirationTime("10m")
      .setIssuer("https://app.example.com/api/auth")
      .setAudience("authenticated")
      .sign(publicKeyBytes)

    await expect(verifyToken(verifyContext, forged)).resolves.toBeNull()
  })

  it("rejects the wrong audience", async () => {
    const token = await signToken(
      { ...signContext, audience: "someone-else" },
      { userId: "user-1" }
    )
    await expect(verifyToken(verifyContext, token)).resolves.toBeNull()
  })

  it("rejects the wrong issuer", async () => {
    const token = await signToken(
      { ...signContext, issuer: "https://evil.example" },
      { userId: "user-1" }
    )
    await expect(verifyToken(verifyContext, token)).resolves.toBeNull()
  })

  it("rejects a token expired beyond the clock tolerance", async () => {
    const token = await signToken(
      { ...signContext, ttl: "-120s" },
      { userId: "user-1" }
    )
    await expect(verifyToken(verifyContext, token)).resolves.toBeNull()
  })

  it("accepts a token inside the 60s skew tolerance", async () => {
    const token = await signToken(
      { ...signContext, ttl: "-30s" },
      { userId: "user-1" }
    )
    await expect(verifyToken(verifyContext, token)).resolves.not.toBeNull()
  })

  it("rejects malformed input", async () => {
    await expect(verifyToken(verifyContext, "not-a-jwt")).resolves.toBeNull()
    await expect(verifyToken(verifyContext, "")).resolves.toBeNull()
  })

  it("enforces no audience constraint when none is configured", async () => {
    const token = await signToken(
      { ...signContext, audience: "anything" },
      { userId: "user-1" }
    )
    const claims = await verifyToken(
      { ...verifyContext, audience: undefined },
      token
    )

    expect(claims?.sub).toBe("user-1")
  })

  it("rejects a correctly signed token that omits exp or iat", async () => {
    // jose checks an expiry it finds and is silent about one it does not, so a
    // token minted elsewhere that leaves `exp` out would otherwise verify and
    // never expire. `TokenClaims` types both as required; this is what makes
    // that true.
    const base = () =>
      new SignJWT({ sub: "user-1" })
        .setProtectedHeader({ alg: "RS256", kid: signContext.kid })
        .setIssuer("https://app.example.com/api/auth")
        .setAudience("authenticated")
    const noExp = await base().setIssuedAt().sign(signContext.signingKey)
    const noIat = await base()
      .setExpirationTime("10m")
      .sign(signContext.signingKey)
    const both = await base()
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(signContext.signingKey)

    await expect(verifyToken(verifyContext, noExp)).resolves.toBeNull()
    await expect(verifyToken(verifyContext, noIat)).resolves.toBeNull()
    // And the same token with both present is fine — it is the absence that fails.
    expect((await verifyToken(verifyContext, both))?.sub).toBe("user-1")
  })
})

const algorithms = [
  { algorithm: "ES256", publicKey: { kty: "EC", crv: "P-256" } },
  { algorithm: "RS256", publicKey: { kty: "RSA", e: "AQAB" } },
  { algorithm: "EdDSA", publicKey: { kty: "OKP", crv: "Ed25519" } }
] as const

describe.each(algorithms)("$algorithm", ({ algorithm, publicKey }) => {
  async function generate(using: JwtAlgorithm) {
    const keys = await generateTestKeys(using)
    const material = await importSigningKey(keys.privateKeyPem, using)
    const context = {
      ...material,
      algorithm: using,
      ttl: "10m",
      claims: { role: "authenticated" }
    } as const

    return { ...keys, ...material, context }
  }

  it("signs and verifies end to end", async () => {
    const { context, kid, publicJwk } = await generate(algorithm)

    const token = await signToken(context, { userId: "user-1" })
    const claims = await verifyToken(
      { keys: createVerificationKeySet(publicJwk), algorithm },
      token
    )

    expect(claims?.sub).toBe("user-1")
    expect(decodeProtectedHeader(token)).toEqual({ alg: algorithm, kid })
    expect(publicJwk).toMatchObject({
      ...publicKey,
      alg: algorithm,
      use: "sig",
      kid
    })
    expect(publicJwk).not.toHaveProperty("d")
  })

  const others = algorithms
    .map((other) => other.algorithm)
    .filter((other) => other !== algorithm)

  it.each(others)("refuses a token signed with %s", async (other) => {
    const { publicJwk, kid } = await generate(algorithm)
    const signer = await generate(other)
    const keys = createVerificationKeySet(publicJwk)

    const token = await signToken({ ...signer.context, kid }, {})

    await expect(verifyToken({ keys, algorithm }, token)).resolves.toBeNull()
    await expect(
      verifyToken({ keys, algorithm: other }, token)
    ).resolves.toBeNull()
  })

  it.each(others)("refuses a private key generated for %s", async (other) => {
    const { privateKeyPem } = await generateTestKeys(other)

    await expect(importSigningKey(privateKeyPem, algorithm)).rejects.toThrow()
  })
})

describe("EdDSA curves", () => {
  it.each(["X25519", "Ed448"])(
    "refuses a key set whose OKP key is on %s",
    async (crv) => {
      const keys = await generateTestKeys("EdDSA")
      const material = await importSigningKey(keys.privateKeyPem, "EdDSA")
      const token = await signToken(
        { ...material, algorithm: "EdDSA", ttl: "10m", claims: {} },
        {}
      )

      await expect(
        verifyToken(
          {
            keys: createVerificationKeySet({ ...material.publicJwk, crv }),
            algorithm: "EdDSA"
          },
          token
        )
      ).resolves.toBeNull()
      await expect(
        verifyToken(
          {
            keys: createVerificationKeySet(material.publicJwk),
            algorithm: "EdDSA"
          },
          token
        )
      ).resolves.not.toBeNull()
    }
  )

  const pem = {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  } as const

  it.each([
    ["X25519", generateKeyPairSync("x25519", pem)],
    ["Ed448", generateKeyPairSync("ed448", pem)]
  ])("refuses a private key on %s", async (_curve, { privateKey }) => {
    await expect(importSigningKey(privateKey, "EdDSA")).rejects.toThrow()
    await expect(
      importSigningKey(generateKeyPairSync("ed25519", pem).privateKey, "EdDSA")
    ).resolves.toMatchObject({ publicJwk: { kty: "OKP", crv: "Ed25519" } })
  })
})

describe("importSigningKey", () => {
  it("derives a public JWK with only public material, under a thumbprint kid", async () => {
    const keys = await generateTestKeys("RS256")
    const { kid, publicJwk } = await importSigningKey(
      keys.privateKeyPem,
      "RS256"
    )

    expect(publicJwk).toMatchObject({
      kty: "RSA",
      use: "sig",
      alg: "RS256",
      kid
    })
    for (const privateComponent of ["d", "p", "q", "dp", "dq", "qi"]) {
      expect(publicJwk).not.toHaveProperty(privateComponent)
    }
  })

  it("gives a new key a new kid", async () => {
    // What lets a verifier holding a cached jwks.json notice a rotation: the
    // first token under the new key names a kid the cached document lacks, so
    // it fetches again instead of checking the token against the old key.
    const current = await generateTestKeys("RS256")
    const next = await generateTestKeys("RS256")

    const asCurrent = await importSigningKey(current.privateKeyPem, "RS256")
    const asNext = await importSigningKey(next.privateKeyPem, "RS256")

    expect(asNext.kid).not.toBe(asCurrent.kid)
  })
})

describe("decodeToken", () => {
  it("returns claims for a token with an invalid signature, proving it must never gate access", async () => {
    const token = await signToken(signContext, { userId: "user-1" })
    const [header, payload] = token.split(".")
    const tampered = `${header}.${payload}.deadbeef`

    expect(await verifyToken(verifyContext, tampered)).toBeNull()
    expect(decodeToken(tampered)?.claims.sub).toBe("user-1")
  })

  it("reports expiry without verifying anything", async () => {
    const live = await signToken(signContext, { userId: "user-1" })
    const dead = await signToken(
      { ...signContext, ttl: "-120s" },
      { userId: "user-1" }
    )

    expect(decodeToken(live)?.expired).toBe(false)
    expect(decodeToken(dead)?.expired).toBe(true)
  })

  it("returns null for malformed input", () => {
    expect(decodeToken("not-a-jwt")).toBeNull()
    expect(decodeToken("")).toBeNull()
  })

  it("decodes a token with no exp as present and not expired, rather than lying about it", async () => {
    // A well-formed JWT may omit `exp`. Decoding is unverified, so the answer is
    // what the token says — `exp` absent, not expired — not null, and not a
    // fabricated number. The type says so too: `claims.exp` is optional here.
    const noExp = await new SignJWT({ sub: "user-1" })
      .setProtectedHeader({ alg: "RS256", kid: signContext.kid })
      .setIssuedAt()
      .sign(signContext.signingKey)

    const decoded = decodeToken(noExp)
    expect(decoded).not.toBeNull()
    expect(decoded?.claims.sub).toBe("user-1")
    expect(decoded?.claims.exp).toBeUndefined()
    expect(decoded?.expired).toBe(false)
  })
})
