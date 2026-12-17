import type {
  AuthOptions,
  EmailChangedNotificationContext,
  PasskeyNotificationContext,
  PasswordUpdatedNotificationContext,
  SignedInNotificationContext
} from "../../src/core/auth-options"
import type { Auth } from "../../src/core/create-auth"
import { createAuth } from "../../src/core/create-auth"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import type { CapturedCode } from "./create-test-internals"
import { TEST_SECRET } from "./create-test-internals"
import { generateTestKeys } from "./generate-test-keys"
import { readSetCookies } from "./request"

const FLOW_COOKIES = [
  "auth-ts.sign-in",
  "auth-ts.identity-verification",
  "auth-ts.email-address-update",
  "auth-ts.phone-number-update",
  "auth-ts.account-deletion",
  "auth-ts.session-revocation",
  "auth-ts.passkey-registration",
  "auth-ts.passkey-deletion",
  "auth-ts.password-update",
  "auth-ts.password-reset"
]

/** A real server wired to in-memory storage, with sends and logs captured. */
export interface TestServer {
  auth: Auth
  db: MemoryDatabase
  sentCodes: CapturedCode[]
  sentNotifications: SignedInNotificationContext[]
  sentEmailChanges: EmailChangedNotificationContext[]
  sentPasskeyChanges: Array<
    PasskeyNotificationContext & { change: "registered" | "deleted" }
  >
  sentPasswordUpdates: PasswordUpdatedNotificationContext[]
  logCalls: Array<{
    level: string
    message: string
    data?: Record<string, unknown>
  }>
}

let cachedKeys:
  | Promise<{ privateKeyPem: string; publicKeyPem: string }>
  | undefined

function testKeys() {
  cachedKeys ??= generateTestKeys("ES256")
  return cachedKeys
}

/**
 * Builds a server through the real `createAuth`.
 *
 * Tests drive the same object consumers do, so the wiring itself — the registry,
 * the middleware, the router — is exercised rather than stubbed.
 *
 * The handler keeps the cookies a browser would: a flow cookie a step sets
 * rides on every later request that does not carry its own, so a test reads as
 * one client starting a flow and then continuing it. A test that wants to be
 * a different client passes the cookie explicitly.
 */
export async function createTestServer(
  overrides: Partial<AuthOptions> = {}
): Promise<TestServer> {
  const { privateKeyPem } = await testKeys()
  const db =
    (overrides.database as MemoryDatabase | undefined) ?? createMemoryDatabase()
  const sentCodes: CapturedCode[] = []
  const sentNotifications: SignedInNotificationContext[] = []
  const sentEmailChanges: EmailChangedNotificationContext[] = []
  const sentPasskeyChanges: TestServer["sentPasskeyChanges"] = []
  const sentPasswordUpdates: PasswordUpdatedNotificationContext[] = []
  const logCalls: TestServer["logCalls"] = []

  const auth = createAuth({
    database: db,
    secret: TEST_SECRET,
    email: {
      sendCode: ({ emailAddress, code, locale, purpose, headers }) => {
        sentCodes.push({
          channel: "email",
          destination: emailAddress,
          code,
          locale,
          purpose,
          headers
        })
      },
      sendSignedInNotification: (context) => {
        sentNotifications.push(context)
      },
      sendEmailChangedNotification: (context) => {
        sentEmailChanges.push(context)
      },
      sendPasskeyRegisteredNotification: (context) => {
        sentPasskeyChanges.push({ ...context, change: "registered" })
      },
      sendPasskeyDeletedNotification: (context) => {
        sentPasskeyChanges.push({ ...context, change: "deleted" })
      },
      sendPasswordUpdatedNotification: (context) => {
        sentPasswordUpdates.push(context)
      }
    },
    jwt: { privateKey: privateKeyPem },
    logLevel: "debug",
    logger: (level, message, data) => {
      logCalls.push({ level, message, ...(data ? { data } : {}) })
    },
    ...overrides
  })

  const jar = new Map<string, string>()
  const handler: Auth["handler"] = async (incoming) => {
    const cookie = incoming.headers.get("cookie")
    const carried = [...jar]
      .filter(([name]) => !cookie?.includes(`${name}=`))
      .map(([name, value]) => `${name}=${value}`)
    let request = incoming
    if (carried.length > 0) {
      const headers = new Headers(incoming.headers)
      headers.set("cookie", [cookie, ...carried].filter(Boolean).join("; "))
      request = new Request(incoming, { headers })
    }
    const response = await auth.handler(request)
    for (const [name, { value }] of readSetCookies(response)) {
      if (!FLOW_COOKIES.includes(name.replace(/^__Host-/, ""))) continue
      if (value === "") jar.delete(name)
      else jar.set(name, value)
    }
    return response
  }

  return {
    auth: { ...auth, handler },
    db,
    sentCodes,
    sentNotifications,
    sentEmailChanges,
    sentPasskeyChanges,
    sentPasswordUpdates,
    logCalls
  }
}
