import {
  decodeBase64,
  decodeBase64urlIgnorePadding,
  encodeBase64urlNoPadding
} from "@oslojs/encoding"
import { type Session, getRequestSessionToken, validateRequestSessionToken } from "./session"
import {
  sessionJWTCookieName,
  createCookieOptions,
  getCookieName,
  getServerCookie
} from "./cookies"
import { constantTimeCompareStrings, sha256 } from "./crypto"
import type { Server, SharedServer } from "./server"
import { hashSessionSecret, parseSessionToken } from "./session_token"
import { toUnixSeconds } from "./time"

export type SessionJWTAlgorithm = "HS256" | "ES256" | "EdDSA" | "RS256"

export interface SessionJWTOptions {
  /**
   * Set to `false` to turn JWTs off for a while. `validateRequestSessionJWT` then reads the
   * database every time.
   */
  enabled?: boolean
  /**
   * How JWTs are signed. `HS256` by default, with a secret that only your own apps have. With `ES256`,
   * `EdDSA` or `RS256`, any service can check them with the public key in `/api/auth/jwks.json`.
   */
  algorithm?: SessionJWTAlgorithm
  /**
   * For `HS256`, at least 32 characters from `openssl rand -base64 32`. Otherwise a private key in
   * PKCS #8 format. To change it, pass a list. The first one signs, and all of them are accepted.
   */
  key: string | string[]
  /**
   * Seconds until a JWT ends. 5 minutes by default, and 7 days at most. A session that was ended
   * from elsewhere can pass for this long.
   */
  expiresIn?: number
  /**
   * The `iss` of JWTs for other services. Your `origin` by default. Supabase finds your keys through
   * it, so it needs the address of your auth route, such as `https://example.com/api/auth`.
   */
  issuer?: string
  /** Who JWTs for other services are for, if a call doesn't say. Your `origin` by default. */
  audience?: string
}

export interface ResolvedSessionJWTOptions {
  enabled: boolean
  issuer: string | null
  audience: string | null
  expiresIn: number
  algorithm: SessionJWTAlgorithm
  keys: string[]
}

export interface SessionJWTInput {
  /**
   * Who the JWT is for, such as the URL of the service. It should refuse any other. By default,
   * `session.jwt.audience`, or your `origin`.
   */
  audience?: string
  /** Anything else the service needs, such as `{ role: "authenticated" }`. The user can read them. */
  claims?: Record<string, unknown>
}

export interface SessionJWT {
  jwt: string
  expiresAt: Date
}

export interface VerifiedSession {
  userId: string
  sessionId: string
}

export interface SessionJWTValidation {
  /** The same as when the JWT was created, with the same default. */
  audience?: string
  /** The issuer of the app that created it, such as `https://example.com`. Your own by default. */
  issuer?: string
}

export interface VerifiedSessionJWT extends VerifiedSession {
  /** Everything in the JWT, including your own claims. */
  claims: Record<string, unknown>
}

export class InvalidSessionJWTError extends Error {
  constructor() {
    super("invalid session JWT")
  }
}

export interface PublicJWK {
  kty: string
  kid: string
  alg: string
  use: string
  /** The rest depends on the algorithm, such as `crv`, `x` and `y`. */
  [member: string]: string
}

export interface JWKS {
  keys: PublicJWK[]
}

interface JWTKey {
  // Null for a secret, which has nothing public to derive it from.
  id: string | null
  signingKey: CryptoKey
  verificationKey: CryptoKey
  publicJWK: Record<string, string> | null
}

// Ended sessions keep working for this long wherever only the JWT is checked. Pilcrow's maximum.
const defaultExpiresIn = 60 * 5
const minExpiresIn = 60
// Supabase's maximum for its own JWTs.
const maxExpiresIn = 60 * 60 * 24 * 7
const clockToleranceSeconds = 60
const minSecretLength = 32

// Neither can be mistaken for the other, even though the same key signs both.
const cookieJWTType = "session+jwt"
const serviceJWTType = "JWT"

const reservedClaims = ["iss", "sub", "aud", "exp", "nbf", "iat", "jti", "sid"]

const importAlgorithms = {
  HS256: { name: "HMAC", hash: "SHA-256" },
  ES256: { name: "ECDSA", namedCurve: "P-256" },
  EdDSA: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
}

const signatureAlgorithms = {
  HS256: { name: "HMAC" },
  ES256: { name: "ECDSA", hash: "SHA-256" },
  EdDSA: { name: "Ed25519" },
  RS256: { name: "RSASSA-PKCS1-v1_5" }
}

// The members that define the key, in the order that RFC 7638 needs for its ID.
const publicJWKMembers = {
  ES256: ["crv", "kty", "x", "y"],
  EdDSA: ["crv", "kty", "x"],
  RS256: ["e", "kty", "n"]
} as const

function decodePrivateKey(key: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(decodeBase64(key.replace(/-----[A-Z ]+-----|\s/g, "")))
}

function isAudience(value: unknown): boolean {
  return typeof value === "string" && value !== ""
}

// In a PEM file, or as DER in base64, where every PKCS #8 key begins with a length and version 0.
function isPrivateKey(key: string): boolean {
  if (key.includes("PRIVATE KEY")) {
    return true
  }

  try {
    const [type, length = 0, ...rest] = decodePrivateKey(key)
    const version = rest.slice(length < 0x80 ? 0 : length & 0x7f)
    return type === 0x30 && [2, 1, 0, 0x30].every((byte, index) => version[index] === byte)
  } catch {
    return false
  }
}

// A key that isn't there yet, such as during a build, fails when it is first used instead.
export function resolveSessionJWTOptions(
  options: SessionJWTOptions | undefined
): ResolvedSessionJWTOptions | null {
  if (options === undefined) {
    return null
  }

  const {
    enabled = true,
    algorithm = "HS256",
    key,
    expiresIn = defaultExpiresIn,
    issuer,
    audience
  } = options

  if (!Object.hasOwn(importAlgorithms, algorithm)) {
    throw new Error("session.jwt.algorithm must be HS256, ES256, EdDSA or RS256")
  }

  if (!Number.isInteger(expiresIn) || expiresIn < minExpiresIn || expiresIn > maxExpiresIn) {
    throw new Error(
      `session.jwt.expiresIn must be a whole number of seconds, from ${minExpiresIn} to ${maxExpiresIn}`
    )
  }

  if (issuer !== undefined && !URL.canParse(issuer)) {
    throw new Error("session.jwt.issuer must be a URL")
  }

  if (audience !== undefined && !isAudience(audience)) {
    throw new Error("session.jwt.audience must be a string that isn't empty")
  }

  const resolved = {
    enabled,
    algorithm,
    expiresIn,
    issuer: issuer ?? null,
    audience: audience ?? null
  }

  // The key isn't used while it's off, so it can be missing.
  if (!enabled || key === undefined) {
    return { ...resolved, keys: [] }
  }

  const keys = Array.from([key].flat())

  if (keys.length < 1) {
    throw new Error("session.jwt.key must not be empty")
  }

  for (const value of keys) {
    if (algorithm === "HS256") {
      if (typeof value !== "string" || value.length < minSecretLength) {
        throw new Error(`session.jwt.key must have at least ${minSecretLength} characters`)
      }

      // A private key here would mean that the algorithm was forgotten.
      if (isPrivateKey(value)) {
        throw new Error("session.jwt.algorithm must be set to use a private key")
      }

      continue
    }

    try {
      if (decodePrivateKey(value).length < 1) {
        throw new Error("empty key")
      }
    } catch {
      throw new Error(`session.jwt.key must be a private key for ${algorithm} in PKCS #8 format`)
    }
  }

  return { ...resolved, keys }
}

async function importSecret(secret: string): Promise<JWTKey> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    importAlgorithms.HS256,
    false,
    ["sign", "verify"]
  )

  return { id: null, signingKey: key, verificationKey: key, publicJWK: null }
}

async function importPrivateKey(
  algorithm: keyof typeof publicJWKMembers,
  privateKey: string
): Promise<JWTKey> {
  const importAlgorithm = importAlgorithms[algorithm]

  try {
    const encoded = decodePrivateKey(privateKey)

    const exportableKey = await crypto.subtle.importKey("pkcs8", encoded, importAlgorithm, true, [
      "sign"
    ])

    const jwk = (await crypto.subtle.exportKey("jwk", exportableKey)) as Record<string, unknown>

    const publicJWK = Object.fromEntries(
      publicJWKMembers[algorithm].map((member) => [member, String(jwk[member])])
    )

    if (algorithm === "RS256" && decodeBase64urlIgnorePadding(publicJWK.n!).length < 256) {
      throw new Error("an RSA key needs at least 2048 bits")
    }

    return {
      id: encodeBase64urlNoPadding(sha256(new TextEncoder().encode(JSON.stringify(publicJWK)))),
      signingKey: await crypto.subtle.importKey("pkcs8", encoded, importAlgorithm, false, ["sign"]),
      verificationKey: await crypto.subtle.importKey("jwk", publicJWK, importAlgorithm, false, [
        "verify"
      ]),
      publicJWK
    }
  } catch (error) {
    throw new Error(
      `session.jwt.key isn't a private key for ${algorithm} in PKCS #8 format: ${String(error)}`
    )
  }
}

const importedKeys = new WeakMap<ResolvedSessionJWTOptions, JWTKey[]>()

async function getKeys(options: ResolvedSessionJWTOptions): Promise<[JWTKey, ...JWTKey[]]> {
  const { algorithm } = options

  // Only finished keys are shared, because Workers can't wait for another request's promise.
  const keys =
    importedKeys.get(options) ??
    (await Promise.all(
      options.keys.map((key) =>
        algorithm === "HS256" ? importSecret(key) : importPrivateKey(algorithm, key)
      )
    ))

  const [signingKey, ...otherKeys] = keys

  if (signingKey === undefined) {
    throw new Error("session.jwt.key is not set")
  }

  importedKeys.set(options, keys)
  return [signingKey, ...otherKeys]
}

function encodeJSON(value: object): string {
  return encodeBase64urlNoPadding(new TextEncoder().encode(JSON.stringify(value)))
}

function decodeJSON(encoded: string): Record<string, unknown> {
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(decodeBase64urlIgnorePadding(encoded))
  )

  if (typeof value !== "object" || value === null) {
    throw new Error("not an object")
  }

  return value as Record<string, unknown>
}

async function signJWT(
  algorithm: SessionJWTAlgorithm,
  { id, signingKey }: JWTKey,
  type: string,
  claims: Record<string, unknown>
): Promise<string> {
  const header = { alg: algorithm, typ: type, ...(id !== null && { kid: id }) }
  const content = `${encodeJSON(header)}.${encodeJSON(claims)}`

  const signature = await crypto.subtle.sign(
    signatureAlgorithms[algorithm],
    signingKey,
    new TextEncoder().encode(content)
  )

  return `${content}.${encodeBase64urlNoPadding(new Uint8Array(signature))}`
}

// Returns the claims of a JWT with a valid signature. Only the configured algorithm is accepted.
async function verifyJWT(
  options: ResolvedSessionJWTOptions,
  type: string,
  jwt: string
): Promise<Record<string, unknown> | null> {
  const keys = await getKeys(options)
  const [encodedHeader, encodedClaims, encodedSignature, ...rest] = jwt.split(".")

  if (encodedClaims === undefined || encodedSignature === undefined || rest.length > 0) {
    return null
  }

  try {
    const header = decodeJSON(encodedHeader!)
    const signature = Uint8Array.from(decodeBase64urlIgnorePadding(encodedSignature))
    const content = new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`)

    if (header.alg !== options.algorithm || header.typ !== type) {
      return null
    }

    for (const { id, verificationKey } of keys) {
      if (
        (header.kid ?? null) === id &&
        (await crypto.subtle.verify(
          signatureAlgorithms[options.algorithm],
          verificationKey,
          signature,
          content
        ))
      ) {
        return decodeJSON(encodedClaims)
      }
    }
  } catch {
    // It's not a JWT.
  }

  return null
}

function hashSessionTokenSecret(sessionToken: string): string {
  return encodeBase64urlNoPadding(hashSessionSecret(parseSessionToken(sessionToken).sessionSecret))
}

// A session can always be extended before the JWT expires, even if it's shorter than usual.
function getCookieJWTDuration({ session }: SharedServer): number {
  return Math.min(session.jwt!.expiresIn, session.expiresIn - session.updateAge)
}

function createExpiration(session: Session, now: number, duration: number): number {
  return Math.min(now + duration, toUnixSeconds(session.expiresAt))
}

function isCurrent(expiresAt: unknown, duration: number): boolean {
  const now = Date.now() / 1000

  return (
    typeof expiresAt === "number" &&
    now < expiresAt &&
    expiresAt <= now + duration + clockToleranceSeconds
  )
}

// The JWT is only valid next to the session token it was created for. After signing out or switching
// accounts, one that is still in the browser is useless, and so is one that arrives late.
async function verifySessionJWT(
  server: Server,
  options: ResolvedSessionJWTOptions,
  sessionToken: string,
  jwt: string
): Promise<VerifiedSession | null> {
  const claims = await verifyJWT(options, cookieJWTType, jwt)

  if (claims === null) {
    return null
  }

  const { sub: userId, sid: sessionId, secretHash, exp: expiresAt } = claims

  if (
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    typeof secretHash !== "string" ||
    !isCurrent(expiresAt, getCookieJWTDuration(server))
  ) {
    return null
  }

  try {
    return parseSessionToken(sessionToken).sessionId === sessionId &&
      constantTimeCompareStrings(hashSessionTokenSecret(sessionToken), secretHash)
      ? { userId, sessionId }
      : null
  } catch {
    return null
  }
}

export function checkSessionJWTOptions({ session, setCookie }: SharedServer): void {
  if (session.jwt === null) {
    throw new Error("validateRequestSessionJWT needs the session.jwt option")
  }

  if (session.jwt.enabled && setCookie === null) {
    throw new Error("validateRequestSessionJWT needs the setCookie option")
  }
}

/** Reads the database only when the browser has no valid JWT, and then sends a new one. */
export async function validateRequestSessionJWT(server: Server): Promise<VerifiedSession> {
  const options = server.session.jwt!

  if (!options.enabled) {
    const { session } = await validateRequestSessionToken(server)
    return { userId: session.userId, sessionId: session.id }
  }

  const requestSessionToken = getRequestSessionToken(server)
  const requestJWT = getServerCookie(server, sessionJWTCookieName)

  if (requestSessionToken !== null && requestJWT !== null) {
    const verified = await verifySessionJWT(server, options, requestSessionToken, requestJWT)

    if (verified !== null) {
      return verified
    }
  }

  const { session, sessionToken } = await validateRequestSessionToken(server)
  const now = toUnixSeconds(new Date())
  const expiresAt = createExpiration(session, now, getCookieJWTDuration(server))
  const [key] = await getKeys(options)

  const jwt = await signJWT(options.algorithm, key, cookieJWTType, {
    sub: session.userId,
    sid: session.id,
    secretHash: hashSessionTokenSecret(sessionToken),
    iat: now,
    exp: expiresAt
  })

  try {
    await server.setCookie?.(getCookieName(server, sessionJWTCookieName), jwt, {
      ...createCookieOptions(server, sessionJWTCookieName, jwt),
      maxAge: expiresAt - now
    })
  } catch {
    // Some frameworks can't set cookies while rendering. A later request sets it.
  }

  return { userId: session.userId, sessionId: session.id }
}

export function checkSessionJWTInput(
  name: string,
  shared: SharedServer,
  { audience, claims = {}, issuer }: SessionJWTInput & SessionJWTValidation = {}
): void {
  if (!shared.session.jwt?.enabled) {
    throw new Error(`${name} needs the session.jwt option, turned on`)
  }

  if (audience !== undefined && !isAudience(audience)) {
    throw new Error("audience must be a string that isn't empty")
  }

  // There's no request here to get either from.
  if ((audience ?? getAudience(shared)) === null) {
    throw new Error(`${name} needs the origin or session.jwt.audience option, or an audience`)
  }

  if ((issuer ?? getIssuer(shared)) === null) {
    throw new Error(`${name} needs the origin or session.jwt.issuer option`)
  }

  const reservedClaim = reservedClaims.find((claim) => Object.hasOwn(claims, claim))

  if (reservedClaim !== undefined) {
    throw new Error(`claims can't include '${reservedClaim}'`)
  }
}

/** For a session that was just checked in the database. */
export async function createSessionJWT(
  shared: SharedServer,
  session: Session,
  { audience, claims }: SessionJWTInput = {}
): Promise<SessionJWT> {
  const options = shared.session.jwt!
  const now = toUnixSeconds(new Date())
  const expiresAt = createExpiration(session, now, options.expiresIn)
  const [key] = await getKeys(options)

  const jwt = await signJWT(options.algorithm, key, serviceJWTType, {
    ...claims,
    iss: getIssuer(shared),
    sub: session.userId,
    aud: audience ?? getAudience(shared),
    sid: session.id,
    iat: now,
    exp: expiresAt
  })

  return { jwt, expiresAt: new Date(expiresAt * 1000) }
}

function getIssuer({ configuredOrigin, session }: SharedServer): string | null {
  return session.jwt!.issuer ?? configuredOrigin
}

function getAudience({ configuredOrigin, session }: SharedServer): string | null {
  return session.jwt!.audience ?? configuredOrigin
}

/** For JWTs from `createSessionJWT`. Never reads the database. */
export async function validateSessionJWT(
  shared: SharedServer,
  jwt: string,
  { audience, issuer }: SessionJWTValidation = {}
): Promise<VerifiedSessionJWT> {
  const claims =
    typeof jwt === "string" ? await verifyJWT(shared.session.jwt!, serviceJWTType, jwt) : null

  if (claims === null) {
    throw new InvalidSessionJWTError()
  }

  const { iss, aud, sub: userId, sid: sessionId, exp: expiresAt } = claims

  if (
    iss !== (issuer ?? getIssuer(shared)) ||
    aud !== (audience ?? getAudience(shared)) ||
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    // Another app that created it can have a longer expiresIn.
    !isCurrent(expiresAt, maxExpiresIn)
  ) {
    throw new InvalidSessionJWTError()
  }

  return { userId, sessionId, claims }
}

export function hasPublicJWKs({ session }: SharedServer): boolean {
  return session.jwt !== null && session.jwt.enabled && session.jwt.algorithm !== "HS256"
}

export function checkJWKSOptions(shared: SharedServer): void {
  if (!shared.session.jwt?.enabled) {
    throw new Error("getJWKS needs the session.jwt option, turned on")
  }

  if (!hasPublicJWKs(shared)) {
    throw new Error("getJWKS needs session.jwt.algorithm to be ES256, EdDSA or RS256")
  }
}

/** The same as `jwks.json`. Only has public keys. */
export async function getJWKS({ session }: SharedServer): Promise<JWKS> {
  const { algorithm } = session.jwt!
  const keys = await getKeys(session.jwt!)

  return {
    keys: keys.flatMap(({ id, publicJWK }) =>
      id === null || publicJWK === null
        ? []
        : [{ ...publicJWK, kty: publicJWK.kty!, kid: id, alg: algorithm, use: "sig" }]
    )
  }
}

// Supabase finds the keys through this. It isn't an OpenID provider that people can sign in with.
export function createOpenIDConfiguration(server: Server): Record<string, unknown> {
  return {
    issuer: getIssuer(server) ?? server.requestOrigin,
    jwks_uri: `${server.requestOrigin}${server.basePath}/jwks.json`,
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: [server.session.jwt!.algorithm]
  }
}
