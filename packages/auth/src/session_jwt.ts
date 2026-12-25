import {
  decodeBase64,
  decodeBase64urlIgnorePadding,
  encodeBase64,
  encodeBase64urlNoPadding
} from "@oslojs/encoding"
import {
  calculateJwkThumbprint,
  type CryptoKey,
  decodeJwt,
  exportJWK,
  importJWK,
  importPKCS8,
  type JWTPayload,
  jwtVerify,
  type JWTVerifyOptions,
  SignJWT,
  UnsecuredJWT
} from "jose"
import { type Session, getRequestSessionToken, validateRequestSessionToken } from "./session"
import {
  sessionJWTCookieName,
  createCookieOptions,
  getCookieName,
  getServerCookie
} from "./cookies"
import { constantTimeCompareStrings } from "./crypto"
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
   * How long a JWT lasts, in the format of `setExpirationTime` in jose, such as `15m` or `1h`. `5m`
   * by default, and `7d` at most. A session that was ended from elsewhere can pass for this long.
   */
  expirationTime?: string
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
  durationSeconds: number
  algorithm: SessionJWTAlgorithm
  keys: string[]
}

/** Every option replaces the one in `session.jwt` for this JWT only. */
export interface SessionJWTInput {
  /**
   * Who the JWT is for, such as the URL of the service. It should refuse any other. By default,
   * `session.jwt.audience`, or your `origin`.
   */
  audience?: string
  /** Who the JWT is from. By default, `session.jwt.issuer`, or your `origin`. */
  issuer?: string
  /** Who the JWT is about. The user ID by default. */
  subject?: string
  /** How long it lasts, such as `15m` or `1h`, and `7d` at most. It never outlasts the session. */
  expirationTime?: string
  algorithm?: SessionJWTAlgorithm
  /** Another key to sign it with. Its public key isn't in `/api/auth/jwks.json`. */
  key?: string | string[]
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

/** Every option replaces the one in `session.jwt` for this JWT only. */
export interface SessionJWTValidation {
  /** The same as when the JWT was created, with the same default. */
  audience?: string
  /** The issuer of the app that created it, such as `https://example.com`. Your own by default. */
  issuer?: string
  algorithm?: SessionJWTAlgorithm
  /** The key it was signed with, if it isn't the one in `session.jwt`. */
  key?: string | string[]
}

export interface VerifiedSessionJWT {
  /** The user ID, unless the JWT was created with another `subject`. */
  subject: string
  sessionId: string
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
  signingKey: CryptoKey | Uint8Array
  verificationKey: CryptoKey | Uint8Array
  publicJWK: Record<string, string> | null
}

// Ended sessions keep working for this long wherever only the JWT is checked. Pilcrow's maximum.
const defaultExpirationTime = "5m"
// Supabase's maximum for its own JWTs.
const maxDurationSeconds = 60 * 60 * 24 * 7
const clockToleranceSeconds = 60
const minSecretLength = 32

// Neither can be mistaken for the other, even though the same key signs both.
const cookieJWTType = "session+jwt"
const serviceJWTType = "JWT"

const reservedClaims = ["iss", "sub", "aud", "exp", "nbf", "iat", "jti", "sid"]

const algorithms: SessionJWTAlgorithm[] = ["HS256", "ES256", "EdDSA", "RS256"]

// The rest of the key is private.
const publicJWKMembers = ["kty", "crv", "x", "y", "n", "e"] as const

function decodePrivateKey(key: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(decodeBase64(key.replace(/-----[A-Z ]+-----|\s/g, "")))
}

// jose reads the time, so it takes exactly what jose takes. This JWT is never used.
function getDurationSeconds(expirationTime: string): number {
  const { exp, iat } = decodeJwt(
    new UnsecuredJWT().setExpirationTime(expirationTime).setIssuedAt().encode()
  )

  return exp! - iat!
}

function checkExpirationTime(name: string, expirationTime: unknown): number {
  try {
    // A number would be a fixed time instead, such as five minutes after 1970 for 300.
    if (typeof expirationTime === "string") {
      const durationSeconds = getDurationSeconds(expirationTime)

      if (durationSeconds > 0 && durationSeconds <= maxDurationSeconds) {
        return durationSeconds
      }
    }
  } catch {
    // jose can't read it.
  }

  throw new Error(`${name} must be a time such as 5m or 1h, and 7d at most`)
}

function checkText(name: string, value: unknown): void {
  if (value !== undefined && (typeof value !== "string" || value === "")) {
    throw new Error(`${name} must be a string that isn't empty`)
  }
}

function checkAlgorithm(name: string, algorithm: SessionJWTAlgorithm): void {
  if (!algorithms.includes(algorithm)) {
    throw new Error(`${name} must be HS256, ES256, EdDSA or RS256`)
  }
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

function checkKeys(path: string, algorithm: SessionJWTAlgorithm, key: string | string[]): string[] {
  const keys = Array.from([key].flat())

  if (keys.length < 1) {
    throw new Error(`${path}key must not be empty`)
  }

  for (const value of keys) {
    if (algorithm === "HS256") {
      if (typeof value !== "string" || value.length < minSecretLength) {
        throw new Error(`${path}key must have at least ${minSecretLength} characters`)
      }

      // A private key here would mean that the algorithm was forgotten.
      if (isPrivateKey(value)) {
        throw new Error(`${path}algorithm must be set to use a private key`)
      }

      continue
    }

    try {
      if (decodePrivateKey(value).length < 1) {
        throw new Error("empty key")
      }
    } catch {
      throw new Error(`${path}key must be a private key for ${algorithm} in PKCS #8 format`)
    }
  }

  return keys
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
    expirationTime = defaultExpirationTime,
    issuer,
    audience
  } = options

  checkAlgorithm("session.jwt.algorithm", algorithm)

  if (issuer !== undefined && !URL.canParse(issuer)) {
    throw new Error("session.jwt.issuer must be a URL")
  }

  checkText("session.jwt.audience", audience)

  const resolved = {
    enabled,
    algorithm,
    durationSeconds: checkExpirationTime("session.jwt.expirationTime", expirationTime),
    issuer: issuer ?? null,
    audience: audience ?? null
  }

  // The key isn't used while it's off, so it can be missing.
  if (!enabled || key === undefined) {
    return { ...resolved, keys: [] }
  }

  return { ...resolved, keys: checkKeys("session.jwt.", algorithm, key) }
}

function importSecret(secret: string): JWTKey {
  const key = new TextEncoder().encode(secret)
  return { id: null, signingKey: key, verificationKey: key, publicJWK: null }
}

async function importPrivateKey(algorithm: string, privateKey: string): Promise<JWTKey> {
  try {
    const encoded = encodeBase64(decodePrivateKey(privateKey))
    const pem = `-----BEGIN PRIVATE KEY-----\n${encoded}\n-----END PRIVATE KEY-----`
    const jwk = await exportJWK(await importPKCS8(pem, algorithm, { extractable: true }))

    const publicJWK = Object.fromEntries(
      publicJWKMembers.flatMap((member) => {
        const value = jwk[member]
        return value === undefined ? [] : [[member, value]]
      })
    )

    if (algorithm === "RS256" && decodeBase64urlIgnorePadding(publicJWK.n!).length < 256) {
      throw new Error("an RSA key needs at least 2048 bits")
    }

    return {
      id: await calculateJwkThumbprint(publicJWK),
      signingKey: await importPKCS8(pem, algorithm),
      verificationKey: await importJWK(publicJWK, algorithm),
      publicJWK
    }
  } catch (error) {
    throw new Error(
      `session.jwt.key isn't a private key for ${algorithm} in PKCS #8 format: ${String(error)}`
    )
  }
}

type JWTKeyOptions = Pick<ResolvedSessionJWTOptions, "algorithm" | "keys">

const importedKeys = new WeakMap<string[], JWTKey[]>()

async function getKeys(options: JWTKeyOptions): Promise<[JWTKey, ...JWTKey[]]> {
  const { algorithm } = options

  // Only finished keys are shared, because Workers can't wait for another request's promise.
  const keys =
    importedKeys.get(options.keys) ??
    (await Promise.all(
      options.keys.map((key) =>
        algorithm === "HS256" ? importSecret(key) : importPrivateKey(algorithm, key)
      )
    ))

  const [signingKey, ...otherKeys] = keys

  if (signingKey === undefined) {
    throw new Error("session.jwt.key is not set")
  }

  importedKeys.set(options.keys, keys)
  return [signingKey, ...otherKeys]
}

async function signJWT(
  algorithm: SessionJWTAlgorithm,
  { id, signingKey }: JWTKey,
  type: string,
  claims: JWTPayload
): Promise<string> {
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: algorithm, typ: type, ...(id !== null && { kid: id }) })
    .sign(signingKey)
}

// Returns the claims of a valid JWT. Only the configured algorithm is accepted.
async function verifyJWT(
  options: JWTKeyOptions,
  type: string,
  jwt: string,
  expected: Pick<JWTVerifyOptions, "issuer" | "audience"> = {}
): Promise<JWTPayload | null> {
  for (const { id, verificationKey } of await getKeys(options)) {
    try {
      const { payload, protectedHeader } = await jwtVerify(jwt, verificationKey, {
        ...expected,
        algorithms: [options.algorithm],
        typ: type,
        requiredClaims: ["sub", "sid", "exp"]
      })

      if ((protectedHeader.kid ?? null) === id) {
        return payload
      }
    } catch {
      // It's for another key, or isn't valid.
    }
  }

  return null
}

function hashSessionTokenSecret(sessionToken: string): string {
  return encodeBase64urlNoPadding(hashSessionSecret(parseSessionToken(sessionToken).sessionSecret))
}

// A session can always be extended before the JWT expires, even if it's shorter than usual.
function getCookieJWTDuration({ session }: SharedServer): number {
  return Math.min(session.jwt!.durationSeconds, session.expiresIn - session.updateAge)
}

function createExpiration(session: Session, now: number, duration: number): number {
  return Math.min(now + duration, toUnixSeconds(session.expiresAt))
}

// Apps that share a key would accept each other's cookies otherwise, which a user can copy. It isn't
// called iss, so that nothing else takes this JWT for one of its own.
function getCookieJWTApp(server: Server): string {
  const { basePath, configuredOrigin, requestOrigin, session } = server
  const app = configuredOrigin ?? session.jwt!.issuer ?? requestOrigin
  return `${app} ${basePath} ${getCookieName(server, sessionJWTCookieName)}`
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

  const { sub: userId, sid: sessionId, app, secretHash, exp: expiresAt } = claims

  if (
    typeof userId !== "string" ||
    typeof sessionId !== "string" ||
    typeof secretHash !== "string" ||
    app !== getCookieJWTApp(server) ||
    // It was created before expirationTime was lowered.
    expiresAt! > Date.now() / 1000 + getCookieJWTDuration(server) + clockToleranceSeconds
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
    app: getCookieJWTApp(server),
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

export interface SessionJWTCall extends JWTKeyOptions {
  issuer: string
  audience: string
  durationSeconds: number
}

/** Adds the defaults to the options of a call. It has no request, so it can't get an origin there. */
export function resolveSessionJWTCall(
  name: string,
  { configuredOrigin, session }: SharedServer,
  options: SessionJWTInput & SessionJWTValidation = {}
): SessionJWTCall {
  const defaults = session.jwt

  if (defaults === null ? options.key === undefined : !defaults.enabled) {
    throw new Error(`${name} needs the session.jwt option, turned on`)
  }

  // Such as a missing environment variable. The default would sign with a key that wasn't meant.
  if (Object.hasOwn(options, "key") && options.key === undefined) {
    throw new Error("key is not set")
  }

  const algorithm = options.algorithm ?? defaults?.algorithm ?? "HS256"
  const issuer = options.issuer ?? defaults?.issuer ?? configuredOrigin
  const audience = options.audience ?? defaults?.audience ?? configuredOrigin
  checkAlgorithm("algorithm", algorithm)
  checkText("issuer", options.issuer)
  checkText("audience", options.audience)
  checkText("subject", options.subject)

  if (audience === null) {
    throw new Error(`${name} needs the origin or session.jwt.audience option, or an audience`)
  }

  if (issuer === null) {
    throw new Error(`${name} needs the origin or session.jwt.issuer option, or an issuer`)
  }

  const reservedClaim = reservedClaims.find((claim) => Object.hasOwn(options.claims ?? {}, claim))

  if (reservedClaim !== undefined) {
    throw new Error(`claims can't include '${reservedClaim}'`)
  }

  const durationSeconds =
    options.expirationTime === undefined && defaults !== null
      ? defaults.durationSeconds
      : checkExpirationTime("expirationTime", options.expirationTime ?? defaultExpirationTime)

  // The same list, so the keys are only imported once.
  const keys =
    options.key === undefined && algorithm === defaults?.algorithm
      ? defaults.keys
      : checkKeys("", algorithm, options.key ?? defaults!.keys)

  return { algorithm, keys, issuer, audience, durationSeconds }
}

/** For a session that was just checked in the database. */
export async function createSessionJWT(
  call: SessionJWTCall,
  session: Session,
  { claims, subject = session.userId }: SessionJWTInput = {}
): Promise<SessionJWT> {
  const now = toUnixSeconds(new Date())
  const expiresAt = createExpiration(session, now, call.durationSeconds)
  const [key] = await getKeys(call)

  const jwt = await signJWT(call.algorithm, key, serviceJWTType, {
    ...claims,
    iss: call.issuer,
    sub: subject,
    aud: call.audience,
    sid: session.id,
    iat: now,
    exp: expiresAt
  })

  return { jwt, expiresAt: new Date(expiresAt * 1000) }
}

/** For JWTs from `createSessionJWT`. Never reads the database. */
export async function validateSessionJWT(
  call: SessionJWTCall,
  jwt: string
): Promise<VerifiedSessionJWT> {
  const { issuer, audience } = call
  const claims = await verifyJWT(call, serviceJWTType, jwt, { issuer, audience })

  if (claims === null || typeof claims.sub !== "string" || typeof claims.sid !== "string") {
    throw new InvalidSessionJWTError()
  }

  return { subject: claims.sub, sessionId: claims.sid, claims }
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
// The origin never comes from the request, because a cache could give the response to someone else.
export function createOpenIDConfiguration({
  basePath,
  configuredOrigin,
  session
}: SharedServer): Record<string, unknown> | null {
  const { algorithm, issuer } = session.jwt!
  const origin = configuredOrigin ?? (issuer === null ? null : new URL(issuer).origin)

  if (origin === null) {
    return null
  }

  return {
    issuer: issuer ?? origin,
    jwks_uri: `${origin}${basePath}/jwks.json`,
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: [algorithm]
  }
}
