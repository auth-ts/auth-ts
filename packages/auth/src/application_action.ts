import { sessionTokenCookieNames } from "./action_definitions"
import { InvalidAuthSessionTokenError, validateRequestAuthSessionToken } from "./auth_session"
import { sendSessionTokenCookies, serializeCookie } from "./cookies"
import { constantTimeCompare } from "./crypto"
import { parent, type WriteStep } from "./database_adapter"
import { ItemNotFoundError } from "./errors"
import {
  createIdentityVerificationSession,
  createIdentityVerificationSessionInsertStep,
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
import {
  setUserIdentityVerified,
  createVerificationDeletionStep,
  createVerificationExpiration,
  deleteUserVerification,
  insertUserVerification
} from "./verification"

export interface ApplicationActionSession<TApplicationAction extends string = string> {
  id: string
  authSessionId: string
  secretHash: Uint8Array
  action: TApplicationAction
  operationId: string
  identityVerified: boolean
  createdAt: Date
}

export interface ApplicationAction<TApplicationAction extends string = string> {
  /** One of the names in applicationActions. */
  action: TApplicationAction
  /** The ID of the operation the user confirmed, as your page showed it. */
  operationId: string
}

export interface ApplicationActionStart<TApplicationAction extends string = string> {
  /** One of the names in applicationActions. */
  action: TApplicationAction
  /** The ID of the details your server saved for this one operation. They must not change later. Without it, a new ID is made. */
  operationId?: string
}

export interface ApplicationActionResult {
  /** The cookies to add to your response if you haven't set setCookie. */
  headers: Headers
}

export interface ApplicationActionStartResult extends ApplicationActionResult {
  operationId: string
}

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
      server,
      authSessionId,
      identityVerificationSessionVerifyingActionApplicationAction,
      applicationActionSession.id,
      now
    )

  const steps: [WriteStep, ...WriteStep[]] = [
    // Changes nothing, but another start or a sign-out has to wait until this one is finished.
    { update: "session", where: { id: authSessionId }, set: {} },
    // The cookies only hold one operation, so the newest one ends the others.
    createVerificationDeletionStep({ sessionId: authSessionId, action: "application" }),
    {
      insert: "verification",
      from: { table: "session", where: { id: authSessionId } },
      values: {
        id: applicationActionSession.id,
        action: "application",
        targetId: applicationActionSession.operationId,
        userId: parent("userId"),
        sessionId: authSessionId,
        secretHash: applicationActionSession.secretHash,
        identifier: applicationActionSession.action,
        createdAt: toUnixSeconds(applicationActionSession.createdAt),
        expiresAt: toUnixSeconds(createVerificationExpiration(applicationActionSession.createdAt))
      }
    },
    ...(server.identityVerification
      ? [createIdentityVerificationSessionInsertStep(server, identityVerificationSession)]
      : [])
  ]

  await insertUserVerification(server, authSessionId, steps)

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
  const record = await server.database.findOne("verification", {
    where: {
      id: applicationActionSessionId,
      action: "application",
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    select: ["sessionId", "secretHash", "identifier", "targetId", "identityVerified", "createdAt"]
  })

  if (record === null) {
    throw new ItemNotFoundError()
  }

  const applicationActionSession: ApplicationActionSession = {
    id: applicationActionSessionId,
    authSessionId: record.sessionId!,
    secretHash: record.secretHash!,
    action: record.identifier!,
    operationId: record.targetId!,
    identityVerified: Boolean(record.identityVerified),
    createdAt: fromUnixSeconds(record.createdAt)
  }

  if (!server.applicationActionNames.includes(applicationActionSession.action)) {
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
  await setUserIdentityVerified(server, applicationActionSessionId, "application_action")
}

export async function completeApplicationActionSession(
  server: Server,
  applicationActionSession: ApplicationActionSession
): Promise<void> {
  const count = await server.database.delete("verification", {
    where: {
      id: applicationActionSession.id,
      action: "application",
      sessionId: applicationActionSession.authSessionId,
      identifier: applicationActionSession.action,
      targetId: applicationActionSession.operationId,
      identityVerified: 1,
      expiresAt: { gt: toUnixSeconds(new Date()) }
    },
    cascade: true
  })

  if (count < 1) {
    throw new ItemNotFoundError()
  }
}

export async function deleteApplicationActionSession(
  server: Server,
  applicationActionSessionId: string
): Promise<void> {
  await deleteUserVerification(server, applicationActionSessionId, "application_action")
}

export function checkApplicationActionRequest(
  server: Server,
  request: Request,
  { action, operationId }: ApplicationAction
): void {
  if (request.method !== "POST") {
    throw new Error("application actions can only be started and completed in a POST request")
  }

  if (!isTrustedRequest(server, request)) {
    throw new Error("application actions can't be started or completed from another site")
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
  { action, operationId }: ApplicationAction
): Promise<ApplicationActionStartResult> {
  const { authSession } = await validateRequestAuthSessionToken(server)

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

  return { operationId, headers }
}

export async function completeApplicationAction(
  server: Server,
  request: Request,
  { action, operationId }: ApplicationAction
): Promise<ApplicationActionResult> {
  const { authSession } = await validateRequestAuthSessionToken(server)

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
    await completeApplicationActionSession(server, applicationActionSession)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      throw new InvalidApplicationActionSessionTokenError()
    }

    throw new Error(`failed to complete application action session: ${String(error)}`)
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
    return { headers: await sendSessionTokenCookies(server, { applicationActionSessionToken: "" }) }
  } catch {
    // It has been completed, so this can't fail anymore. The cookie left behind is worthless.
    return {
      headers: new Headers({
        "Set-Cookie": serializeCookie(server, applicationActionSessionTokenCookieName, "")
      })
    }
  }
}
