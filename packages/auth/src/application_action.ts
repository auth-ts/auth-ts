import { sessionTokenCookieNames } from "./action_definitions"
import { InvalidAuthSessionTokenError, validateRequestAuthSessionToken } from "./auth_session"
import { sendSessionTokenCookies, serializeSessionTokenCookie } from "./cookies"
import { constantTimeCompare } from "./crypto"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  type IdentityVerificationSession,
  identityVerificationSessionVerifyingActionApplicationAction
} from "./identity_verification"
import { generateItemId, generateLongItemId } from "./random"
import {
  logApplicationActionCompletedRequestEvent,
  logApplicationActionStartedRequestEvent
} from "./request_events"
import { getClientIPAddress, isTrustedRequest, type Server } from "./server"
import {
  createSessionToken,
  generateSessionSecret,
  getCookie,
  hashSessionSecret,
  parseSessionToken
} from "./session"
import { fromUnixSeconds, getCurrentTimeSecondPrecision, toUnixSeconds } from "./time"

export interface ApplicationActionSession<TApplicationAction extends string = string> {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  action: TApplicationAction
  operationId: string
  identityVerified: boolean
  createdAt: Date
}

export interface ApplicationActionOperation<TApplicationAction extends string = string> {
  /** One of the names in applicationActions. */
  action: TApplicationAction
  /** A unique ID your server made for this one operation. Its details must not change later. */
  operationId: string
}

export interface ApplicationActionResult {
  /** The cookies to add to your response if you haven't set setCookie. */
  headers: Headers
}

const applicationActionSessionDurationSeconds = 60 * 60

function compareSecretAgainstHash(
  applicationActionSession: ApplicationActionSession,
  secret: Uint8Array
): boolean {
  return constantTimeCompare(hashSessionSecret(secret), applicationActionSession.secretHash)
}

export async function createApplicationActionSession(
  server: Server,
  authSessionId: string,
  action: string,
  operationId: string
): Promise<{
  applicationActionSession: ApplicationActionSession
  applicationActionSessionSecret: Uint8Array
  identityVerificationSession: IdentityVerificationSession
  identityVerificationSessionSecret: Uint8Array
}> {
  const now = getCurrentTimeSecondPrecision()

  const applicationActionSessionSecret = generateSessionSecret()

  const applicationActionSession: ApplicationActionSession = {
    id: generateItemId(),
    authSessionId,
    secretHash: hashSessionSecret(applicationActionSessionSecret),
    action,
    operationId,
    identityVerified: false,
    createdAt: now
  }

  const { identityVerificationSession, identityVerificationSessionSecret } =
    createIdentityVerificationSession(
      authSessionId,
      identityVerificationSessionVerifyingActionApplicationAction,
      applicationActionSession.id,
      now
    )

  const results = await server.database.transaction([
    // Changes nothing, but another start or a sign-out has to wait until this one is finished.
    {
      statement: "UPDATE auth_session SET user_id = user_id WHERE id = ? RETURNING id",
      params: [authSessionId]
    },
    // The cookies only hold one operation, so the newest one ends the others.
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'application_action' AND auth_session_id = ?",
            params: [authSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM application_action_session WHERE auth_session_id = ?",
      params: [authSessionId]
    },
    {
      statement: `INSERT INTO application_action_session (id, auth_session_id, secret_hash, action, operation_id, created_at)
SELECT ?, id, ?, ?, ?, ? FROM auth_session WHERE id = ?`,
      params: [
        applicationActionSession.id,
        applicationActionSession.secretHash,
        applicationActionSession.action,
        applicationActionSession.operationId,
        toUnixSeconds(applicationActionSession.createdAt),
        authSessionId
      ]
    },
    ...(server.identityVerification
      ? [
          {
            statement: `INSERT INTO identity_verification_session (id, auth_session_id, secret_hash, verifying_action, verifying_action_id, passkey_verification_challenge, created_at)
SELECT ?, id, ?, ?, ?, ?, ? FROM auth_session WHERE id = ?`,
            params: [
              identityVerificationSession.id,
              identityVerificationSession.secretHash,
              identityVerificationSession.verifyingAction,
              identityVerificationSession.verifyingActionId,
              identityVerificationSession.passkeyVerificationChallenge,
              toUnixSeconds(identityVerificationSession.createdAt),
              authSessionId
            ]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }

  return {
    applicationActionSession,
    applicationActionSessionSecret,
    identityVerificationSession,
    identityVerificationSessionSecret
  }
}

export async function getApplicationActionSession(
  server: Server,
  applicationActionSessionId: string
): Promise<ApplicationActionSession> {
  const row = await server.database.queryOne(
    "SELECT auth_session_id, secret_hash, action, operation_id, identity_verified, created_at FROM application_action_session WHERE id = ?",
    [applicationActionSessionId]
  )

  if (row === null) {
    throw new ItemNotFoundError()
  }

  const applicationActionSession: ApplicationActionSession = {
    id: applicationActionSessionId,
    authSessionId: row.string(0),
    secretHash: row.bytes(1),
    action: row.string(2),
    operationId: row.string(3),
    identityVerified: Boolean(row.number(4)),
    createdAt: fromUnixSeconds(row.number(5))
  }

  if (
    Date.now() - applicationActionSession.createdAt.getTime() >=
      applicationActionSessionDurationSeconds * 1000 ||
    !server.applicationActionNames.includes(applicationActionSession.action)
  ) {
    throw new ItemNotFoundError()
  }

  return applicationActionSession
}

export class InvalidApplicationActionSessionTokenError extends Error {
  constructor() {
    super("invalid application action session token")
  }
}

export class IdentityNotVerifiedError extends Error {
  constructor() {
    super("identity not verified")
  }
}

export async function validateApplicationActionSessionToken(
  server: Server,
  applicationActionSessionToken: string
): Promise<ApplicationActionSession> {
  let applicationActionSessionId: string
  let applicationActionSessionSecret: Uint8Array

  try {
    ;({ sessionId: applicationActionSessionId, sessionSecret: applicationActionSessionSecret } =
      parseSessionToken(applicationActionSessionToken))
  } catch {
    throw new InvalidApplicationActionSessionTokenError()
  }

  let applicationActionSession: ApplicationActionSession

  try {
    applicationActionSession = await getApplicationActionSession(server, applicationActionSessionId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidApplicationActionSessionTokenError()
    }

    throw new Error(`failed to get application action session: ${String(error)}`)
  }

  if (!compareSecretAgainstHash(applicationActionSession, applicationActionSessionSecret)) {
    throw new InvalidApplicationActionSessionTokenError()
  }

  return applicationActionSession
}

export const applicationActionSessionTokenCookieName: string =
  sessionTokenCookieNames.applicationActionSessionToken

export async function validateRequestApplicationActionSessionToken(
  server: Server,
  request: Request
): Promise<{
  applicationActionSession: ApplicationActionSession
  applicationActionSessionToken: string
}> {
  const applicationActionSessionToken = getCookie(request, applicationActionSessionTokenCookieName)

  if (applicationActionSessionToken === null) {
    throw new InvalidApplicationActionSessionTokenError()
  }

  const applicationActionSession = await validateApplicationActionSessionToken(
    server,
    applicationActionSessionToken
  )

  return { applicationActionSession, applicationActionSessionToken }
}

export async function setApplicationActionSessionAsUserIdentityVerified(
  server: Server,
  applicationActionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    {
      statement:
        "UPDATE application_action_session SET identity_verified = 1 WHERE id = ? AND identity_verified = 0 RETURNING id",
      params: [applicationActionSessionId]
    },
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'application_action' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM application_action_session WHERE application_action_session.id = ? AND application_action_session.identity_verified = 1)",
            params: [applicationActionSessionId, applicationActionSessionId]
          }
        ]
      : [])
  ])

  if (results[0] === undefined || results[0].count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function completeApplicationAction(
  server: Server,
  applicationActionSession: ApplicationActionSession
): Promise<void> {
  const result = await server.database.query(
    "DELETE FROM application_action_session WHERE id = ? AND auth_session_id = ? AND action = ? AND operation_id = ? AND identity_verified = 1 AND created_at > ? RETURNING id",
    [
      applicationActionSession.id,
      applicationActionSession.authSessionId,
      applicationActionSession.action,
      applicationActionSession.operationId,
      Math.floor(Date.now() / 1000) - applicationActionSessionDurationSeconds
    ]
  )

  if (result.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteApplicationActionSession(
  server: Server,
  applicationActionSessionId: string
): Promise<void> {
  const results = await server.database.transaction([
    ...(server.identityVerificationTable
      ? [
          {
            statement:
              "DELETE FROM identity_verification_session WHERE verifying_action = 'application_action' AND verifying_action_id = ? AND EXISTS (SELECT 1 FROM application_action_session WHERE id = ?)",
            params: [applicationActionSessionId, applicationActionSessionId]
          }
        ]
      : []),
    {
      statement: "DELETE FROM application_action_session WHERE id = ? RETURNING id",
      params: [applicationActionSessionId]
    }
  ])

  const applicationActionSessionRows = results.at(-1)

  if (applicationActionSessionRows === undefined || applicationActionSessionRows.count() < 1) {
    throw new ItemNotFoundError()
  }
}

export function checkApplicationActionRequest(
  server: Server,
  request: Request,
  { action, operationId }: ApplicationActionOperation
): void {
  if (request.method !== "POST") {
    throw new Error("application actions can only be started and consumed in a POST request")
  }

  if (!isTrustedRequest(server, request)) {
    throw new Error("application actions can't be started or consumed from another site")
  }

  if (!server.applicationActionNames.includes(action)) {
    throw new Error(`'${action}' is not in applicationActions`)
  }

  if (typeof operationId !== "string" || operationId === "") {
    throw new Error("operationId must be a string that isn't empty")
  }
}

export async function startApplicationAction(
  server: Server,
  request: Request,
  { action, operationId }: ApplicationActionOperation
): Promise<ApplicationActionResult> {
  const { authSession } = await validateRequestAuthSessionToken(server, request)

  let applicationActionSession: ApplicationActionSession
  let applicationActionSessionSecret: Uint8Array
  let identityVerificationSession: IdentityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      applicationActionSession,
      applicationActionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createApplicationActionSession(server, authSession.id, action, operationId))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidAuthSessionTokenError()
    }

    throw new Error(`failed to create application action session: ${String(error)}`)
  }

  logApplicationActionStartedRequestEvent(
    server,
    generateLongItemId(),
    getClientIPAddress(server, request),
    authSession.id,
    authSession.userId,
    applicationActionSession.id,
    applicationActionSession.action,
    server.identityVerification ? identityVerificationSession.id : null
  )

  const headers = await sendSessionTokenCookies(server, {
    ...getExtendedAuthSessionToken(server),
    applicationActionSessionToken: createSessionToken(
      applicationActionSession.id,
      applicationActionSessionSecret
    ),
    ...(server.identityVerification && {
      identityVerificationSessionToken: createSessionToken(
        identityVerificationSession.id,
        identityVerificationSessionSecret
      )
    })
  })

  return { headers }
}

export async function consumeApplicationAction(
  server: Server,
  request: Request,
  { action, operationId }: ApplicationActionOperation
): Promise<ApplicationActionResult> {
  const { authSession } = await validateRequestAuthSessionToken(server, request)

  const { applicationActionSession } = await validateRequestApplicationActionSessionToken(
    server,
    request
  )

  if (
    applicationActionSession.authSessionId !== authSession.id ||
    applicationActionSession.action !== action ||
    applicationActionSession.operationId !== operationId
  ) {
    throw new InvalidApplicationActionSessionTokenError()
  }

  if (!applicationActionSession.identityVerified) {
    throw new IdentityNotVerifiedError()
  }

  try {
    await completeApplicationAction(server, applicationActionSession)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidApplicationActionSessionTokenError()
    }

    throw new Error(`failed to complete application action: ${String(error)}`)
  }

  logApplicationActionCompletedRequestEvent(
    server,
    generateLongItemId(),
    getClientIPAddress(server, request),
    authSession.id,
    authSession.userId,
    applicationActionSession.id,
    applicationActionSession.action
  )

  try {
    const headers = await sendSessionTokenCookies(server, {
      ...getExtendedAuthSessionToken(server),
      applicationActionSessionToken: ""
    })

    return { headers }
  } catch {
    // It has been consumed, so this can't fail anymore. The cookie left behind is worthless.
    return {
      headers: new Headers({
        "Set-Cookie": serializeSessionTokenCookie(server, "applicationActionSessionToken", "")
      })
    }
  }
}

// With setCookie, validateRequestAuthSessionToken has already renewed this cookie.
function getExtendedAuthSessionToken(server: Server): { authSessionToken?: string } {
  return server.setCookie === null && server.extendedAuthSessionToken !== null
    ? { authSessionToken: server.extendedAuthSessionToken }
    : {}
}
