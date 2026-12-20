import { resolveAuthConfig } from "../../src/core/auth-config"
import type { AuthInternals } from "../../src/core/auth-internals"
import { createAuthInternals } from "../../src/core/auth-internals"
import type { AuthOptions, SendCodeContext } from "../../src/core/auth-options"
import type { LogLevel } from "../../src/lib/logger"
import type { MemoryDatabase } from "../../src/lib/memory-database"
import { createMemoryDatabase } from "../../src/lib/memory-database"
import { beforeWrite } from "./before-write"
import { generateTestKeys } from "./generate-test-keys"

export const TEST_SECRET = "auth-ts-test-secret-0123456789abcdefghij"

export interface CapturedCode {
  channel: "email" | "sms"
  destination: string
  code: string
  locale: string
  purpose: SendCodeContext["purpose"]
  headers: Headers
}

export interface TestInternals {
  internals: AuthInternals
  db: MemoryDatabase
  sentCodes: CapturedCode[]
  logCalls: Array<{
    level: string
    message: string
    data?: Record<string, unknown>
  }>
  privateKeyPem: string
}

let cachedKeys:
  | Promise<{ privateKeyPem: string; publicKeyPem: string }>
  | undefined

function testKeys() {
  cachedKeys ??= generateTestKeys("ES256")
  return cachedKeys
}

export async function createTestInternals(
  overrides: Partial<AuthOptions> & { logLevel?: LogLevel } = {}
): Promise<TestInternals> {
  const { privateKeyPem } = await testKeys()
  const db =
    (overrides.database as MemoryDatabase | undefined) ?? createMemoryDatabase()
  beforeWrite(db)
  const sentCodes: CapturedCode[] = []
  const logCalls: TestInternals["logCalls"] = []

  const config = resolveAuthConfig({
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
      }
    },
    logLevel: overrides.logLevel ?? "debug",
    logger: (level, message, data) => {
      logCalls.push({ level, message, ...(data ? { data } : {}) })
    },
    ...overrides,
    jwt: { privateKey: privateKeyPem, ...overrides.jwt },
    ...(overrides.sms
      ? {
          sms: {
            sendCode: ({ phoneNumber, code, locale, purpose, headers }) => {
              sentCodes.push({
                channel: "sms",
                destination: phoneNumber,
                code,
                locale,
                purpose,
                headers
              })
            }
          }
        }
      : {})
  })

  return {
    internals: createAuthInternals(config),
    db,
    sentCodes,
    logCalls,
    privateKeyPem
  }
}
