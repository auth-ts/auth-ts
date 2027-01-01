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
  decodeProtectedHeader,
  exportJWK,
  importJWK,
  importPKCS8,
  type JWTPayload,
  jwtVerify,
  type JWTVerifyOptions,
  SignJWT,
  UnsecuredJWT
} from "jose"
import { isFeatureConfigured } from "./feature_options"
import { checkURL } from "./option_checks"
import type { Session } from "./public_results"
import {
  getRequestSessionToken,
  InvalidSessionTokenError,
  validateRequestSessionToken
} from "./session"
import {
  sessionJWTCookieName,
  createCookieOptions,
  getCookieName,
  getServerCookie,
  getSessionId,
  isEndedSession
} from "./cookies"
import { constantTimeCompareStrings, sha256 } from "./crypto"
import type { Server, SharedServer } from "./server"
import { isTemporarySessionToken, parseSessionToken } from "./session_token"
import { fromUnixSeconds, toUnixSeconds } from "./time"

export type SessionJWTAlgorithm = "HS256" | "RS256"

// Not an interface, because the declarations of an app can't name one that isn't exported.
type JWTSettings = {
  /**
   * Set to `false` to turn JWTs off for a while. `validateRequestSessionJWT` then reads the
   * database every time.
   */
  enabled?: boolean
  /**
   * How JWTs are signed. `HS256` by default, with a secret that only your own apps have. With `RS256`,
   * any service can check them with the public key in `/api/auth/jwks.json`.
   */
  algorithm?: SessionJWTAlgorithm
  /**
   * For `HS256`, at least 32 characters from `openssl rand -base64 32`. For `RS256`, a private RSA key
   * in PKCS #8 format. Use 3072 bits. It needs at least 2048. To change it, pass a list. The first one
   * signs, and all of them are accepted. Only `enabled: false` works without one.
   */
  key?: string | string[]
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

export type SessionJWTOptions = JWTSettings & ({ enabled: false } | { key: string | string[] })

export interface ResolvedSessionJWTOptions {
  enabled: boolean
  issuer: string | null
  audience: string | null
  durationSeconds: number
  algorithm: SessionJWTAlgorithm
  keys: string[]
}

/** Every option replaces the one in `jwt` for this JWT only. */
export interface SessionJWTInput {
  /**
   * Who the JWT is for, such as the URL of the service. It should refuse any other. By default,
   * `jwt.audience`, or your `origin`.
   */
  audience?: string
  /** Who the JWT is from. By default, `jwt.issuer`, or your `origin`. */
  issuer?: string
  /** The `sub` of the JWT. The user ID by default. */
  subject?: string
  /** How long it lasts, such as `15m` or `1h`, and `7d` at most. It never outlasts the session. */
  expirationTime?: string
  algorithm?: SessionJWTAlgorithm
  /** Another key to sign it with. Its public key isn't in `/api/auth/jwks.json`. */
  key?: string | string[]
  /** Anything else the service needs, such as `{ role: "authenticated" }`. The user can read them. */
  claims?: Record<string, unknown>
}

/** Every option replaces the one in `jwt` for this JWT only. */
export interface SessionJWTValidation {
  /** The same as when the JWT was created, with the same default. */
  audience?: string
  /** The issuer of the app that created it, such as `https://example.com`. Your own by default. */
  issuer?: string
  algorithm?: SessionJWTAlgorithm
  /** The key it was signed with, if it isn't the one in `jwt`. */
  key?: string | string[]
}

/** The session in a JWT, as it was when the JWT was created. */
export interface ValidatedSession {
  id: string
  userId: string
  createdAt: Date
  updatedAt: Date
  expiresAt: Date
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
  /** The rest of the public key, `n` and `e`. */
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
const minSecretLength = 32

// Neither can be mistaken for the other, even though the same key signs both.
const cookieJWTType = "session+jwt"
const serviceJWTType = "JWT"

const reservedClaims = ["iss", "sub", "aud", "exp", "nbf", "iat", "jti", "session"]

const algorithms: SessionJWTAlgorithm[] = ["HS256", "RS256"]

// The rest of the key is private.
const publicJWKMembers = ["kty", "n", "e"] as const

function decodePrivateKey(key: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(decodeBase64(key.replace(/-----[A-Z ]+-----|\s/g, "")))
}

// jose reads the time, so it takes exactly what jose takes. This JWT is never used.
function getDurationSeconds(expirationTime: string): number {
  while (true) {
    const { iat, exp, nbf } = decodeJwt(
      new UnsecuredJWT()
        .setIssuedAt()
        .setExpirationTime(expirationTime)
        .setNotBefore(new Date())
        .encode()
    )

    // Otherwise a new second began in between, and the result could be a second off.
    if (iat === nbf) {
      return exp! - iat!
    }
  }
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
    throw new Error(`${name} must be HS256 or RS256`)
  }
}

// How "ssh-", "ecdsa" and "sk-" begin in base64, after their length.
const sshPublicKeyPattern = /AAAA(?:[BC]3NzaC1|E2VjZHNh|[GI]nNrL)/

// A private or public key in any format, in a PEM file, as JSON, for SSH, or as DER in any base64.
// DER is a sequence that has the length of the rest at the start, and begins with a number or another
// sequence.
function isKeyPair(key: string): boolean {
  if (
    key.includes("-----BEGIN ") ||
    /"(kty|keys)"\s*:/.test(key) ||
    sshPublicKeyPattern.test(key)
  ) {
    return true
  }

  try {
    const base64url = key.replace(/\s/g, "").replaceAll("+", "-").replaceAll("/", "_")
    const der = decodeBase64urlIgnorePadding(base64url)
    const lengthBytes = der[1]! < 0x80 ? 0 : der[1]! & 0x7f
    const content = der.subarray(2 + lengthBytes)

    const length =
      lengthBytes === 0
        ? der[1]
        : der.subarray(2, 2 + lengthBytes).reduce((total, byte) => total * 256 + byte, 0)

    return der[0] === 0x30 && length === content.length && [0x02, 0x30].includes(content[0]!)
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

      // The algorithm was forgotten. With a public key as the secret, anyone could sign.
      if (isKeyPair(value)) {
        throw new Error(
          `${path}key must be a secret for HS256. To use a private key, ${path}algorithm must be set`
        )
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
  option: SessionJWTOptions | false | undefined
): ResolvedSessionJWTOptions | null {
  // JavaScript can also pass null.
  if (!isFeatureConfigured(option)) {
    return null
  }

  const options = option === false ? { enabled: false } : option

  if (typeof options !== "object" || !(options.enabled === false || "key" in options)) {
    throw new Error("jwt needs a key. To turn it off, set it to false")
  }

  const {
    enabled = true,
    algorithm = "HS256",
    key,
    expirationTime = defaultExpirationTime,
    issuer,
    audience
  }: JWTSettings & { key?: string | string[] } = options

  checkAlgorithm("jwt.algorithm", algorithm)

  // It can also be a name, such as urn:example:auth. With // it's a URL, and can have a password.
  const isName = typeof issuer === "string" && /^(urn|did):(?!\/\/)[^\s\p{Cc}]+$/iu.test(issuer)

  if (issuer !== undefined && !isName) {
    checkURL("jwt.issuer", issuer)
  }

  checkText("jwt.audience", audience)

  const resolved = {
    enabled,
    algorithm,
    durationSeconds: checkExpirationTime("jwt.expirationTime", expirationTime),
    issuer: issuer ?? null,
    audience: audience ?? null
  }

  if ([key].flat().some((value: unknown) => value !== undefined && typeof value !== "string")) {
    throw new Error("jwt.key must be a string or a list of strings")
  }

  // The key isn't used while it's off, so it can be missing.
  if (!enabled || key === undefined) {
    return { ...resolved, keys: [] }
  }

  return { ...resolved, keys: checkKeys("jwt.", algorithm, key) }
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

    const modulus = decodeBase64urlIgnorePadding(publicJWK.n!)

    // The first byte can start with zeros.
    if (modulus.length * 8 - (Math.clz32(modulus[0]!) - 24) < 2048) {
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
      `jwt.key isn't a private key for ${algorithm} in PKCS #8 format: ${String(error)}`
    )
  }
}

type JWTKeyOptions = Pick<ResolvedSessionJWTOptions, "algorithm" | "keys">

// Reading a private key takes much longer than checking a JWT, also for a key that calls pass.
const importedPrivateKeys = new Map<string, JWTKey>()
const maxImportedPrivateKeyCount = 100

async function getPrivateKey(algorithm: string, privateKey: string): Promise<JWTKey> {
  // A hash, so that the key itself isn't kept in memory.
  const name = hashText(`${algorithm} ${privateKey}`)
  const importedKey = importedPrivateKeys.get(name)

  if (importedKey !== undefined) {
    return importedKey
  }

  // Only finished keys are shared, because Workers can't wait for another request's promise.
  const key = await importPrivateKey(algorithm, privateKey)
  const [oldestName] = importedPrivateKeys.keys()

  if (oldestName !== undefined && importedPrivateKeys.size >= maxImportedPrivateKeyCount) {
    importedPrivateKeys.delete(oldestName)
  }

  importedPrivateKeys.set(name, key)
  return key
}

async function getKeys({ algorithm, keys }: JWTKeyOptions): Promise<[JWTKey, ...JWTKey[]]> {
  const [signingKey, ...otherKeys] = await Promise.all(
    keys.map((key) => (algorithm === "HS256" ? importSecret(key) : getPrivateKey(algorithm, key)))
  )

  if (signingKey === undefined) {
    throw new Error("jwt.key is not set")
  }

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

function getKeyId(jwt: string): string | null | undefined {
  try {
    return decodeProtectedHeader(jwt).kid ?? null
  } catch {
    return undefined
  }
}

// Returns the payload of a valid JWT. Only the configured algorithm is accepted.
async function verifyJWT(
  options: JWTKeyOptions,
  type: string,
  jwt: string,
  expected: Pick<JWTVerifyOptions, "issuer" | "audience"> = {}
): Promise<JWTPayload | null> {
  const keyId = getKeyId(jwt)

  for (const { id, verificationKey } of await getKeys(options)) {
    // Checking a signature takes a while, so a made-up JWT isn't checked with every key.
    if (id !== keyId) {
      continue
    }

    try {
      const { payload } = await jwtVerify(jwt, verificationKey, {
        ...expected,
        algorithms: [options.algorithm],
        typ: type,
        requiredClaims: ["iat", "exp"]
      })

      return payload
    } catch {
      // It's for another secret, or isn't valid.
    }
  }

  return null
}

// Other services can read it, so it has no IP address or browser, and never the hash of the secret.
function createSessionClaim(session: Session): Record<string, unknown> {
  return {
    id: session.id,
    user_id: session.userId,
    created_at: toUnixSeconds(session.createdAt),
    updated_at: toUnixSeconds(session.updatedAt),
    expires_at: toUnixSeconds(session.expiresAt)
  }
}

const isText = (value: unknown): value is string => typeof value === "string"

// The last second that a Date can have.
const maxUnixSeconds = 8_640_000_000_000

const isTime = (value: unknown): value is number =>
  Number.isInteger(value) && Math.abs(value as number) <= maxUnixSeconds

function parseSessionClaim(payload: JWTPayload | null): ValidatedSession | null {
  const session = payload?.session

  if (typeof session !== "object" || session === null) {
    return null
  }

  const {
    id,
    user_id: userId,
    created_at: createdAt,
    updated_at: updatedAt,
    expires_at: expiresAt
  } = session as Record<string, unknown>

  if (
    !isText(id) ||
    !isText(userId) ||
    !isTime(createdAt) ||
    !isTime(updatedAt) ||
    !isTime(expiresAt)
  ) {
    return null
  }

  return {
    id,
    userId,
    createdAt: fromUnixSeconds(createdAt),
    updatedAt: fromUnixSeconds(updatedAt),
    expiresAt: fromUnixSeconds(expiresAt)
  }
}

// Not the hash in the database, which never leaves the server.
function hashText(text: string): string {
  return encodeBase64urlNoPadding(sha256(new TextEncoder().encode(text)))
}

function hashSessionToken(sessionToken: string): string {
  const { sessionId, sessionSecret } = parseSessionToken(sessionToken)
  return hashText(`${sessionJWTCookieName}:${sessionId}:${encodeBase64(sessionSecret)}`)
}

function createExpiration(
  session: Pick<Session, "expiresAt">,
  issuedAt: number,
  duration: number
): number {
  return Math.min(issuedAt + duration, toUnixSeconds(session.expiresAt))
}

// Only a check that reads the database extends the session, so the JWT ends once that's due. Someone
// who stays active would be signed out otherwise.
function createCookieJWTExpiration(
  { jwt, session: { updateAge } }: SharedServer,
  session: Pick<Session, "updatedAt" | "expiresAt">,
  issuedAt: number
): number {
  return Math.min(
    createExpiration(session, issuedAt, jwt!.durationSeconds),
    toUnixSeconds(session.updatedAt) + updateAge
  )
}

// Apps that share a key would accept each other's cookies otherwise, which a user can copy. It isn't
// called iss, so that nothing else takes this JWT for one of its own.
function getCookieJWTApp(server: Server): string {
  const { basePath, configuredOrigin, cookieDomain, jwt, requestOrigin } = server
  // Subdomains that share their cookies also share the JWT, or each switch between them would read the
  // database. Browsers ignore the case and a dot at the start of the domain.
  const sharedDomain = cookieDomain?.replace(/^\./, "").toLowerCase()
  const configured = sharedDomain ?? configuredOrigin
  // A request can name any address, so that never counts as one from the options.
  const address = configured === null ? { request: requestOrigin } : { configured }
  // Several apps can have the same issuer.
  const app = [address, jwt!.issuer, basePath, getCookieName(server, sessionJWTCookieName)]
  return JSON.stringify(app)
}

// The JWT is only valid next to the session token it was created for. After signing out or switching
// accounts, one that is still in the browser is useless, and so is one that arrives late.
async function verifySessionJWT(
  server: Server,
  options: ResolvedSessionJWTOptions,
  sessionToken: string,
  jwt: string
): Promise<ValidatedSession | null> {
  const sessionId = getSessionId(sessionToken)

  // These are quick, so they come before the signature.
  if (sessionId === null || isEndedSession(server, sessionId)) {
    return null
  }

  const claims = await verifyJWT(options, cookieJWTType, jwt)
  const session = parseSessionClaim(claims)

  if (claims === null || session === null) {
    return null
  }

  const { app, tokenHash, iat: issuedAt, exp: expiresAt } = claims
  const { maxAge } = server.session

  if (
    typeof tokenHash !== "string" ||
    app !== getCookieJWTApp(server) ||
    // It was created before expirationTime, updateAge or maxAge was lowered.
    expiresAt! > createCookieJWTExpiration(server, session, issuedAt!) ||
    (maxAge !== null && session.expiresAt.getTime() > session.createdAt.getTime() + maxAge * 1000)
  ) {
    return null
  }

  try {
    return parseSessionToken(sessionToken).sessionId === session.id &&
      constantTimeCompareStrings(hashSessionToken(sessionToken), tokenHash)
      ? session
      : null
  } catch {
    return null
  }
}

export function checkSessionJWTOptions({ jwt, setCookie }: SharedServer): void {
  if (jwt === null) {
    throw new Error("validateRequestSessionJWT needs the jwt option")
  }

  if (jwt.enabled && setCookie === null) {
    throw new Error("validateRequestSessionJWT needs the setCookie option")
  }
}

/** Reads the database only when the browser has no valid JWT, and then sends a new one. */
export async function validateRequestSessionJWT(server: Server): Promise<ValidatedSession> {
  const options = server.jwt!
  const requestSessionToken = getRequestSessionToken(server)
  const requestJWT = getServerCookie(server, sessionJWTCookieName)

  if (options.enabled && requestSessionToken !== null && requestJWT !== null) {
    const verified = await verifySessionJWT(server, options, requestSessionToken, requestJWT)

    if (verified !== null) {
      return verified
    }
  }

  const { session, sessionToken } = await validateRequestSessionToken(server)
  const { id, userId, createdAt, updatedAt } = session
  const validatedSession = { id, userId, createdAt, updatedAt, expiresAt: session.expiresAt }

  if (!options.enabled) {
    return validatedSession
  }

  const now = toUnixSeconds(new Date())
  const expiresAt = createCookieJWTExpiration(server, session, now)

  // The times of a JWT are rounded down, so this can already be the second in which the session is
  // due to be extended or ends.
  if (expiresAt <= now) {
    return validatedSession
  }

  const [key] = await getKeys(options)

  const jwt = await signJWT(options.algorithm, key, cookieJWTType, {
    session: createSessionClaim(session),
    app: getCookieJWTApp(server),
    tokenHash: hashSessionToken(sessionToken),
    iat: now,
    exp: expiresAt
  })

  try {
    const { maxAge: _, ...cookieOptions } = createCookieOptions(server, sessionJWTCookieName, jwt)

    await server.setCookie?.(getCookieName(server, sessionJWTCookieName), jwt, {
      ...cookieOptions,
      // Closing the browser ends a session that isn't remembered, so its JWT goes too.
      ...(!isTemporarySessionToken(sessionToken) && { maxAge: expiresAt - now })
    })
  } catch {
    // Some frameworks can't set cookies while rendering. A later request sets it.
  }

  return validatedSession
}

export interface SessionJWTCall extends JWTKeyOptions {
  issuer: string
  audience: string
  durationSeconds: number
}

/** Adds the defaults to the options of a call. It has no request, so it can't get an origin there. */
export function resolveSessionJWTCall(
  name: string,
  { configuredOrigin, jwt: defaults }: SharedServer,
  options: SessionJWTInput & SessionJWTValidation = {}
): SessionJWTCall {
  if (defaults === null ? options.key === undefined : !defaults.enabled) {
    throw new Error(`${name} needs the jwt option, turned on`)
  }

  // Such as a missing environment variable. With the default, the JWT could be for another service.
  for (const option of ["key", "audience", "issuer"] as const) {
    if (Object.hasOwn(options, option) && options[option] === undefined) {
      throw new Error(`${option} is not set`)
    }
  }

  const algorithm = options.algorithm ?? defaults?.algorithm ?? "HS256"
  const issuer = options.issuer ?? defaults?.issuer ?? configuredOrigin
  const audience = options.audience ?? defaults?.audience ?? configuredOrigin
  checkAlgorithm("algorithm", algorithm)
  checkText("issuer", options.issuer)
  checkText("audience", options.audience)
  checkText("subject", options.subject)

  if (audience === null) {
    throw new Error(`${name} needs the origin or jwt.audience option, or an audience`)
  }

  if (issuer === null) {
    throw new Error(`${name} needs the origin or jwt.issuer option, or an issuer`)
  }

  const reservedClaim = reservedClaims.find((claim) => Object.hasOwn(options.claims ?? {}, claim))

  if (reservedClaim !== undefined) {
    throw new Error(`claims can't include '${reservedClaim}'`)
  }

  const durationSeconds =
    options.expirationTime === undefined && defaults !== null
      ? defaults.durationSeconds
      : checkExpirationTime("expirationTime", options.expirationTime ?? defaultExpirationTime)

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
): Promise<string> {
  const now = toUnixSeconds(new Date())

  // A JWT can't last for a part of a second, so this includes the one in which the session ends.
  if (toUnixSeconds(session.expiresAt) <= now) {
    throw new InvalidSessionTokenError()
  }

  const [key] = await getKeys(call)

  return await signJWT(call.algorithm, key, serviceJWTType, {
    ...claims,
    iss: call.issuer,
    sub: subject,
    aud: call.audience,
    session: createSessionClaim(session),
    iat: now,
    exp: createExpiration(session, now, call.durationSeconds)
  })
}

/** For JWTs from `createSessionJWT`. Never reads the database. */
export async function validateSessionJWT(
  call: SessionJWTCall,
  jwt: string
): Promise<ValidatedSession> {
  const { issuer, audience } = call
  const payload = await verifyJWT(call, serviceJWTType, jwt, { issuer, audience })
  const session = parseSessionClaim(payload)

  if (session === null) {
    throw new InvalidSessionJWTError()
  }

  return session
}

export function hasPublicJWKs({ jwt }: SharedServer): boolean {
  return jwt !== null && jwt.enabled && jwt.algorithm !== "HS256"
}

export function checkJWKSOptions(shared: SharedServer): void {
  if (!shared.jwt?.enabled) {
    throw new Error("getJWKS needs the jwt option, turned on")
  }

  if (!hasPublicJWKs(shared)) {
    throw new Error("getJWKS needs jwt.algorithm to be RS256")
  }
}

/** The same as `jwks.json`. Only has public keys. */
export async function getJWKS({ jwt }: SharedServer): Promise<JWKS> {
  const { algorithm } = jwt!
  // The same key can be in the list twice, and services refuse two keys with the same ID.
  const keys = new Map((await getKeys(jwt!)).map((key) => [key.id, key]))

  return {
    keys: [...keys.values()].flatMap(({ id, publicJWK }) =>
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
  jwt
}: SharedServer): Record<string, unknown> | null {
  const { algorithm, issuer } = jwt!
  const origin = configuredOrigin ?? (issuer === null ? null : new URL(issuer).origin)

  // Nothing can load the keys from any other address, such as urn:example, which has the origin "null".
  if (origin === null || !/^https?:/.test(origin)) {
    return null
  }

  return {
    issuer: issuer ?? origin,
    jwks_uri: `${origin}${basePath}/jwks.json`,
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: [algorithm]
  }
}
