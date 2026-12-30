import { generateKeyPairSync } from "node:crypto"
import { expect } from "vitest"
import { getSessionIdKey } from "../../src/action_definitions"
import type { ActionName } from "../../src/client"
import {
  type Auth,
  InvalidSessionJWTError,
  InvalidSessionTokenError,
  ItemNotFoundError,
  type OAuthProvider,
  type Session
} from "../../src/index"
import { encryptOAuthTokens } from "../../src/oauth_token_encryption"
import { actions } from "./actions"
import { type Browser, origin } from "./app"
import { DocumentDatabase } from "./document_database"
import { createProviderServer } from "./provider"
import { createParityAuths } from "./typed_parity"

interface Call {
  action: ActionName
  values: Record<string, unknown>
}

const identifiers = [
  { emailAddress: "user@example.com" },
  { phoneNumber: "+14155550123" },
  { username: "ada" }
]

// These take any identifier that the app is set up for.
const identifierActions: ActionName[] = ["start_signup", "sign_in", "start_password_reset"]

// Valid values for every action.
async function getCalls(): Promise<Call[]> {
  const calls: Call[] = []

  const browser = {
    cookies: new Map(),
    run: async (action: ActionName, values: Call["values"]) => {
      calls.push({ action, values })
      return "ok"
    }
  } as unknown as Browser

  for (const { run, sessions } of actions) {
    // This browser doesn't add the IDs of its cookies.
    const keys = sessions.map(getSessionIdKey).filter((key) => key !== null)
    await run(browser, Object.fromEntries(keys.map((key) => [key, "a"])))
  }

  return calls.flatMap(({ action, values: { emailAddress, ...values } }) => {
    if (identifierActions.includes(action)) {
      return identifiers.map((identifier) => ({ action, values: { ...values, ...identifier } }))
    }

    return [{ action, values: emailAddress === undefined ? values : { ...values, emailAddress } }]
  })
}

// The endpoint answers 400 when an action is turned off, or when it can't use the identifier.
async function isAcceptedBy(auth: Pick<Auth, "handleRequest">, call: Call): Promise<boolean> {
  const { status } = await auth.handleRequest({
    request: new Request(`${origin}/api/auth/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      body: JSON.stringify(call)
    })
  })

  expect([200, 400], call.action).toContain(status)
  return status === 200
}

const userId = "user"
const id = "a"
const createdAt = new Date(0)
const accessToken = "token"
const bytes = new Uint8Array([1])

// Something saved for every option, as if each was on before.
async function createDatabase(provider: OAuthProvider): Promise<DocumentDatabase> {
  const database = new DocumentDatabase()
  await database.insert("user", { values: { id: userId, createdAt, updatedAt: createdAt } })

  await database.insert("passkey", {
    values: {
      id,
      userId,
      createdAt,
      name: "Key",
      webauthnCredentialId: bytes,
      webauthnAuthenticatorId: bytes,
      cosePublicKey: bytes,
      backupEligible: false,
      signCount: 0
    }
  })

  const tokens = await encryptOAuthTokens(
    "acme",
    provider,
    { accessToken, refreshToken: null, accessTokenExpiresAt: null },
    `acme:${id}`
  )

  await database.insert("oauthAccount", {
    values: {
      id,
      userId,
      createdAt,
      updatedAt: createdAt,
      provider: "acme",
      providerUserId: id,
      label: "Ada",
      ...tokens
    }
  })

  await database.insert("twoFactor", { values: { id, userId, createdAt, method: "totp" } })
  await database.insert("recoveryCode", { values: { id, userId, createdAt, codeHash: bytes } })
  return database
}

// How the server says that a method has nothing to do in this setup.
const refusal =
  /needs the jwt option|needs the setCookie option|needs jwt\.algorithm|is not in applicationActions/

function isRefusal(error: unknown): boolean {
  return (
    error instanceof ItemNotFoundError || (error instanceof Error && refusal.test(error.message))
  )
}

// Any other error fails the test, because then the call doesn't show whether the method works.
async function succeeds<T>(promise: Promise<T>, check: (value: T) => void): Promise<boolean> {
  let value: T

  try {
    value = await promise
  } catch (error) {
    if (isRefusal(error)) {
      return false
    }

    throw error
  }

  check(value)
  return true
}

// The request has no cookies, so a method that works says that there is no session or JWT.
async function throwsOnly(
  promise: Promise<unknown>,
  expected: new (...values: never[]) => Error
): Promise<boolean> {
  const error: unknown = await promise.then(
    () => new Error(`didn't throw ${expected.name}`),
    (reason: unknown) => reason
  )

  if (error instanceof expected) {
    return true
  }

  if (isRefusal(error)) {
    return false
  }

  throw error
}

interface MethodCall {
  // As written in the code that has to compile.
  args: string
  isUseful: (auth: Auth) => Promise<boolean>
}

const jwtOptions = {
  key: "a session jwt secret with 32 characters",
  issuer: "https://example.com",
  audience: "a"
}

const session: Session = {
  id,
  userId,
  createdAt: new Date(),
  updatedAt: new Date(),
  expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  ipAddress: null,
  ipCountry: null,
  userAgent: null
}

const operation = { action: "export_data", operationId: id }

const submit = () =>
  new Request(origin, { method: "POST", headers: { "Sec-Fetch-Site": "same-origin" } })

// The methods that no action decides about, and two that do. The others follow the actions above.
const methodCalls: Partial<Record<keyof Auth, MethodCall>> = {
  getUserPasskeys: {
    args: `"a"`,
    isUseful: async (auth) => (await auth.getUserPasskeys(userId)).length > 0
  },
  getUserPasskeyCount: {
    args: `"a"`,
    isUseful: async (auth) => (await auth.getUserPasskeyCount(userId)) > 0
  },
  getPasskey: {
    args: `"a"`,
    isUseful: (auth) => succeeds(auth.getPasskey(id), (passkey) => expect(passkey.id).toBe(id))
  },
  getUserOAuthAccounts: {
    args: `"a"`,
    isUseful: async (auth) => (await auth.getUserOAuthAccounts(userId)).length > 0
  },
  getOAuthAccount: {
    args: `"a"`,
    isUseful: (auth) => succeeds(auth.getOAuthAccount(id), (account) => expect(account.id).toBe(id))
  },
  getOAuthAccessToken: {
    args: `"a"`,
    isUseful: (auth) =>
      succeeds(auth.getOAuthAccessToken(id), (token) => expect(token).toBe(accessToken))
  },
  getUserTwoFactorMethods: {
    args: `"a"`,
    isUseful: async (auth) => (await auth.getUserTwoFactorMethods(userId)).length > 0
  },
  getUserRecoveryCodeCount: {
    args: `"a"`,
    isUseful: async (auth) => (await auth.getUserRecoveryCodeCount(userId)) > 0
  },
  startApplicationAction: {
    args: `request, { action: "export_data" }`,
    isUseful: (auth) =>
      throwsOnly(auth.startApplicationAction(submit(), operation), InvalidSessionTokenError)
  },
  completeApplicationAction: {
    args: `request, { action: "export_data", operationId: "a" }`,
    isUseful: (auth) =>
      throwsOnly(auth.completeApplicationAction(submit(), operation), InvalidSessionTokenError)
  },
  validateRequestSessionJWT: {
    args: "request",
    isUseful: (auth) =>
      throwsOnly(auth.validateRequestSessionJWT(submit()), InvalidSessionTokenError)
  },
  createSessionJWT: {
    args: `session, { key: "a" }`,
    isUseful: (auth) =>
      succeeds(auth.createSessionJWT(session, { ...jwtOptions, algorithm: "HS256" }), (jwt) =>
        expect(jwt.split(".")).toHaveLength(3)
      )
  },
  validateSessionJWT: {
    args: `"a", { key: "a" }`,
    isUseful: (auth) =>
      throwsOnly(
        auth.validateSessionJWT("a", { ...jwtOptions, algorithm: "HS256" }),
        InvalidSessionJWTError
      )
  },
  getJWKS: {
    args: "",
    isUseful: (auth) => succeeds(auth.getJWKS(), ({ keys }) => expect(keys).toHaveLength(1))
  }
}

/** The calls to add to typed_parity.ts, which only compile if the types agree with every server. */
export async function createParityCalls(): Promise<string> {
  const calls = await getCalls()
  const { config } = createProviderServer()

  const database = await createDatabase(config)

  const { privateKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" }
  })

  // Conditional setups are different in each.
  const servers = [true, false].map((flag) => createParityAuths(database, config, flag, privateKey))

  const isAccepted = async (name: string, call: Call) =>
    (await Promise.all(servers.map((auths) => isAcceptedBy(auths[name]!, call)))).includes(true)

  const lines: string[] = []

  // Otherwise a value could be the reason for an error below, instead of the action.
  for (const call of calls) {
    const isUsernameSignup = call.action === "start_signup" && "username" in call.values
    expect(await isAccepted("everything", call), call.action).toBe(!isUsernameSignup)
  }

  for (const name of Object.keys(servers[0]!)) {
    lines.push(`export const ${name}Calls = async (): Promise<void> => {`)
    lines.push(`  const client = createAuthClient<Auths["${name}"]>()`)

    for (const call of calls) {
      if (!(await isAccepted(name, call))) {
        lines.push(`  // @ts-expect-error the server refuses ${call.action} with ${name}`)
      }

      lines.push(`  await client.sendAction("${call.action}", ${JSON.stringify(call.values)})`)
    }

    lines.push("}")
    lines.push(`export const ${name}AuthMethods = async (`)
    lines.push(`  auth: Auths["${name}"],`)
    lines.push("  request: Request,")
    lines.push(`  session: Parameters<Auth["createSessionJWT"]>[0]`)
    lines.push("): Promise<void> => {")

    for (const [method, { args, isUseful }] of Object.entries(methodCalls)) {
      // The object has every method, whatever its type says.
      const useful = await Promise.all(servers.map((auths) => isUseful(auths[name] as Auth)))

      if (!useful.includes(true)) {
        lines.push(`  // @ts-expect-error ${method} does nothing with ${name}`)
      }

      lines.push(`  await auth.${method}(${args})`)
    }

    lines.push("}")
  }

  return lines.join("\n")
}
