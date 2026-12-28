import { constantTimeCompare, sha256 } from "./crypto"
import { decodeBase64, decodeHex, encodeBase64, encodeHexLowerCase } from "@oslojs/encoding"
import { ItemNotFoundError } from "./errors"
import type { Server } from "./server"

export function generateSessionSecret(): Uint8Array {
  const secret = new Uint8Array(32)
  crypto.getRandomValues(secret)
  return secret
}

export function hashSessionSecret(secret: Uint8Array): Uint8Array {
  return sha256(secret)
}

export function compareSecretAgainstHash(
  { secretHash }: { secretHash: Uint8Array },
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), secretHash)
}

// Cookies and tokens can have an ID with only these characters. The two words are the end of other
// cookie names.
const plainIdPattern = /^(?!0x|(?:renewed|temporary)$)[a-z0-9]+$/

// Random strings and integers stay the same. Any other ID is encoded, so that it can't end a cookie
// name or the ID in a token early, and two IDs never look the same.
export function encodeId(id: string): string {
  return plainIdPattern.test(id) ? id : `0x${encodeHexLowerCase(new TextEncoder().encode(id))}`
}

// Null unless it's exactly what the function above returns for an ID.
export function decodeId(encodedId: string): string | null {
  if (plainIdPattern.test(encodedId)) {
    return encodedId
  }

  if (!/^0x(?:[0-9a-f]{2})+$/.test(encodedId)) {
    return null
  }

  const id = new TextDecoder().decode(decodeHex(encodedId.slice(2)))
  return encodeId(id) === encodedId ? id : null
}

export function createSessionToken(sessionId: string, sessionSecret: Uint8Array): string {
  return encodeId(sessionId) + "." + encodeBase64(sessionSecret)
}

// Ends the token in a session cookie, one without a Max-Age. The cookie is all that differs.
const temporarySessionTokenSuffix = ".temporary"

export function createTemporarySessionToken(sessionToken: string): string {
  return sessionToken + temporarySessionTokenSuffix
}

export function isTemporarySessionToken(sessionToken: string): boolean {
  return sessionToken.endsWith(temporarySessionTokenSuffix)
}

export function parseSessionToken(sessionToken: string): {
  sessionId: string
  sessionSecret: Uint8Array
} {
  const sessionTokenParts = isTemporarySessionToken(sessionToken)
    ? sessionToken.slice(0, -temporarySessionTokenSuffix.length).split(".")
    : sessionToken.split(".")

  if (sessionTokenParts.length !== 2) {
    throw new Error("invalid part count")
  }

  const sessionId = decodeId(sessionTokenParts[0]!)
  const encodedSessionSecret = sessionTokenParts[1]!
  let sessionSecret: Uint8Array

  if (sessionId === null) {
    throw new Error("invalid id")
  }

  try {
    sessionSecret = decodeBase64(encodedSessionSecret)
  } catch (error) {
    throw new Error(`failed to decode secret: ${String(error)}`)
  }

  return { sessionId, sessionSecret }
}

// Finds the session of a flow by its token. Which records count, such as unexpired ones, is up to
// `getSession`. Everything else, such as who owns the session, is checked by the flow.
export async function validateFlowSessionToken<FlowSession extends { secretHash: Uint8Array }>(
  server: Server,
  flowSessionToken: string,
  {
    getSession,
    invalidTokenError,
    label
  }: {
    // Throws ItemNotFoundError if there is none. Any other error is a failed read.
    getSession: (server: Server, flowSessionId: string) => Promise<FlowSession>
    invalidTokenError: new () => Error
    // What a failed read calls the session in the logs.
    label: string
  }
): Promise<FlowSession> {
  let flowSessionId: string
  let flowSessionSecret: Uint8Array

  try {
    ;({ sessionId: flowSessionId, sessionSecret: flowSessionSecret } =
      parseSessionToken(flowSessionToken))
  } catch {
    throw new invalidTokenError()
  }

  let flowSession: FlowSession

  try {
    flowSession = await getSession(server, flowSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new invalidTokenError()
    }

    throw new Error(`failed to get ${label}: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(flowSession, flowSessionSecret)) {
    throw new invalidTokenError()
  }

  return flowSession
}

export function getCookieNames(request: Request): string[] {
  return (request.headers.get("Cookie") ?? "")
    .split(";")
    .filter((item) => item.includes("="))
    .map((item) => item.slice(0, item.indexOf("=")).trim())
}

export function getCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie")

  if (cookieHeader === null) {
    return null
  }

  for (const item of cookieHeader.split(";")) {
    const separatorIndex = item.indexOf("=")

    if (separatorIndex < 0) {
      continue
    }

    if (item.slice(0, separatorIndex).trim() === name) {
      try {
        return decodeURIComponent(item.slice(separatorIndex + 1).trim())
      } catch {
        return null
      }
    }
  }

  return null
}
