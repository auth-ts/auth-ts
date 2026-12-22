import type { ActionResult } from "./actions"
import {
  type AuthSession,
  InvalidAuthSessionTokenError,
  validateAuthSessionToken
} from "./auth_session"
import { sendOAuthAccountDisconnectedNotificationEmail } from "./emails"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  InvalidIdentityVerificationSessionTokenError,
  validateIdentityVerificationSessionToken,
  getIdentityVerificationMethodErrorCode
} from "./identity_verification"
import { issueIdentityVerificationSessionOAuthState } from "./identity_verification_oauth"
import {
  emailTypeOAuthAccountDisconnectedNotification,
  logActionInternalError,
  logRequestEmail
} from "./logging"
import { createAuthorizationURL, getOAuthProvider, resolveRedirectURL } from "./oauth"
import { getOAuthAccount, getUserOAuthAccounts } from "./oauth_account"
import {
  createOAuthAccountConnectionSession,
  deleteOAuthAccountConnectionSession,
  InvalidOAuthAccountConnectionSessionTokenError,
  issueOAuthAccountConnectionSessionState,
  type OAuthAccountConnectionSession,
  validateOAuthAccountConnectionSessionToken
} from "./oauth_account_connection"
import {
  completeOAuthAccountDisconnection,
  createOAuthAccountDisconnectionSession,
  deleteOAuthAccountDisconnectionSession,
  InvalidOAuthAccountDisconnectionSessionTokenError,
  type OAuthAccountDisconnectionSession,
  validateOAuthAccountDisconnectionSessionToken
} from "./oauth_account_disconnection"
import {
  createOAuthSigninSession,
  deleteOAuthSigninSession,
  InvalidOAuthSigninSessionTokenError,
  validateOAuthSigninSessionToken
} from "./oauth_signin"
import {
  logOAuthAccountConnectionStartedRequestEvent,
  logOAuthAccountDisconnectionCompletedRequestEvent,
  logOAuthAccountDisconnectionStartedRequestEvent,
  logOAuthSigninStartedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { createSessionToken } from "./session"
import { checkOtherSigninMethod } from "./signin_method"
import { getUser } from "./user"

export const actionStartOAuthSignin = "start_oauth_signin"
export const actionCancelOAuthSignin = "cancel_oauth_signin"

export const actionIssueIdentityVerificationOAuthAuthorizationURL =
  "issue_identity_verification_oauth_authorization_url"

export const actionStartOAuthAccountConnection = "start_oauth_account_connection"
export const actionCancelOAuthAccountConnection = "cancel_oauth_account_connection"
export const actionIssueOAuthAccountConnectionAuthorizationURL =
  "issue_oauth_account_connection_authorization_url"

export const actionStartOAuthAccountDisconnection = "start_oauth_account_disconnection"
export const actionCancelOAuthAccountDisconnection = "cancel_oauth_account_disconnection"
export const actionConfirmOAuthAccountDisconnection = "confirm_oauth_account_disconnection"

export async function validateActionAuthSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string
): Promise<
  { authSession: AuthSession } | { errorCode: "invalid_auth_session_token" | "unexpected_error" }
> {
  let authSession

  try {
    authSession = await validateAuthSessionToken(server, authSessionToken)
  } catch (error) {
    if (error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "invalid_auth_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { authSession }
}

async function validateActionOAuthAccountConnectionSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  oauthAccountConnectionSessionToken: string
): Promise<
  | { oauthAccountConnectionSession: OAuthAccountConnectionSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_oauth_account_connection_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let oauthAccountConnectionSession

  try {
    oauthAccountConnectionSession = await validateOAuthAccountConnectionSessionToken(
      server,
      oauthAccountConnectionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidOAuthAccountConnectionSessionTokenError) {
      return { errorCode: "invalid_oauth_account_connection_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate oauth account connection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (oauthAccountConnectionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!oauthAccountConnectionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { oauthAccountConnectionSession }
}

async function validateActionOAuthAccountDisconnectionSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  oauthAccountDisconnectionSessionToken: string
): Promise<
  | { authSession: AuthSession; oauthAccountDisconnectionSession: OAuthAccountDisconnectionSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_oauth_account_disconnection_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let oauthAccountDisconnectionSession

  try {
    oauthAccountDisconnectionSession = await validateOAuthAccountDisconnectionSessionToken(
      server,
      oauthAccountDisconnectionSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidOAuthAccountDisconnectionSessionTokenError) {
      return { errorCode: "invalid_oauth_account_disconnection_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate oauth account disconnection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (oauthAccountDisconnectionSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!oauthAccountDisconnectionSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { authSession, oauthAccountDisconnectionSession }
}

export async function startOAuthSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  providerName: string,
  redirectURL: string,
  errorURL: string
): Promise<ActionResult<"start_oauth_signin">> {
  const provider = getOAuthProvider(server, providerName)

  if (provider === null) {
    return { errorCode: "oauth_provider_not_found" }
  }

  const resolvedRedirectURL = resolveRedirectURL(server, redirectURL)

  if (resolvedRedirectURL === null) {
    return { errorCode: "invalid_redirect_url" }
  }

  const resolvedErrorURL = resolveRedirectURL(server, errorURL)

  if (resolvedErrorURL === null) {
    return { errorCode: "invalid_error_url" }
  }

  let oauthSigninSession
  let oauthSigninSessionSecret: Uint8Array
  let state: string
  let codeVerifier: string

  try {
    ;({ oauthSigninSession, oauthSigninSessionSecret, state, codeVerifier } =
      await createOAuthSigninSession(server, providerName, resolvedRedirectURL, resolvedErrorURL))
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartOAuthSignin,
      `failed to create oauth signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logOAuthSigninStartedRequestEvent(server, requestId, clientIPAddress, oauthSigninSession.id)

  const oauthSigninSessionToken = createSessionToken(
    oauthSigninSession.id,
    oauthSigninSessionSecret
  )

  const authorizationURL = createAuthorizationURL(
    server,
    providerName,
    provider,
    state,
    codeVerifier
  )

  return { values: { oauthSigninSessionToken, authorizationURL } }
}

export async function cancelOAuthSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  oauthSigninSessionToken: string
): Promise<ActionResult<"cancel_oauth_signin">> {
  let oauthSigninSession

  try {
    oauthSigninSession = await validateOAuthSigninSessionToken(server, oauthSigninSessionToken)
  } catch (error) {
    if (error instanceof InvalidOAuthSigninSessionTokenError) {
      return { errorCode: "invalid_oauth_signin_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelOAuthSignin,
      `failed to validate oauth signin session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deleteOAuthSigninSession(server, oauthSigninSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelOAuthSignin,
      `failed to delete oauth signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function issueIdentityVerificationOAuthAuthorizationURLAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  providerName: string,
  redirectURL: string,
  errorURL: string
): Promise<ActionResult<"issue_identity_verification_oauth_authorization_url">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueIdentityVerificationOAuthAuthorizationURL,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let identityVerificationSession

  try {
    identityVerificationSession = await validateIdentityVerificationSessionToken(
      server,
      identityVerificationSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidIdentityVerificationSessionTokenError) {
      return { errorCode: "invalid_identity_verification_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationOAuthAuthorizationURL,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationOAuthAuthorizationURL,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "oauth"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  const provider = getOAuthProvider(server, providerName)

  if (provider === null) {
    return { errorCode: "oauth_provider_not_found" }
  }

  const resolvedRedirectURL = resolveRedirectURL(server, redirectURL)

  if (resolvedRedirectURL === null) {
    return { errorCode: "invalid_redirect_url" }
  }

  const resolvedErrorURL = resolveRedirectURL(server, errorURL)

  if (resolvedErrorURL === null) {
    return { errorCode: "invalid_error_url" }
  }

  let oauthAccounts

  try {
    oauthAccounts = await getUserOAuthAccounts(server, authSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationOAuthAuthorizationURL,
      `failed to get user oauth accounts: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!oauthAccounts.some((oauthAccount) => oauthAccount.provider === providerName)) {
    return { errorCode: "oauth_account_not_found" }
  }

  let state: string
  let codeVerifier: string

  try {
    ;({ state, codeVerifier } = await issueIdentityVerificationSessionOAuthState(
      server,
      identityVerificationSession.id,
      providerName,
      resolvedRedirectURL,
      resolvedErrorURL
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationOAuthAuthorizationURL,
      `failed to issue identity verification session oauth state: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const authorizationURL = createAuthorizationURL(
    server,
    providerName,
    provider,
    state,
    codeVerifier
  )

  return { values: { authorizationURL } }
}

export async function startOAuthAccountConnectionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  providerName: string,
  redirectURL: string,
  errorURL: string
): Promise<ActionResult<"start_oauth_account_connection">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionStartOAuthAccountConnection,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  if (getOAuthProvider(server, providerName) === null) {
    return { errorCode: "oauth_provider_not_found" }
  }

  const resolvedRedirectURL = resolveRedirectURL(server, redirectURL)

  if (resolvedRedirectURL === null) {
    return { errorCode: "invalid_redirect_url" }
  }

  const resolvedErrorURL = resolveRedirectURL(server, errorURL)

  if (resolvedErrorURL === null) {
    return { errorCode: "invalid_error_url" }
  }

  let oauthAccountConnectionSession
  let oauthAccountConnectionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      oauthAccountConnectionSession,
      oauthAccountConnectionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createOAuthAccountConnectionSession(
      server,
      authSession.id,
      providerName,
      resolvedRedirectURL,
      resolvedErrorURL
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartOAuthAccountConnection,
      `failed to create oauth account connection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logOAuthAccountConnectionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    oauthAccountConnectionSession.id,
    identityVerificationSession.id
  )

  const oauthAccountConnectionSessionToken = createSessionToken(
    oauthAccountConnectionSession.id,
    oauthAccountConnectionSessionSecret
  )

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { oauthAccountConnectionSessionToken, identityVerificationSessionToken } }
}

export async function cancelOAuthAccountConnectionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  oauthAccountConnectionSessionToken: string
): Promise<ActionResult<"cancel_oauth_account_connection">> {
  const validated = await validateActionOAuthAccountConnectionSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelOAuthAccountConnection,
    authSessionToken,
    oauthAccountConnectionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { oauthAccountConnectionSession } = validated

  try {
    await deleteOAuthAccountConnectionSession(server, oauthAccountConnectionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelOAuthAccountConnection,
      `failed to delete oauth account connection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function issueOAuthAccountConnectionAuthorizationURLAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  oauthAccountConnectionSessionToken: string
): Promise<ActionResult<"issue_oauth_account_connection_authorization_url">> {
  const validated = await validateActionOAuthAccountConnectionSession(
    server,
    requestId,
    clientIPAddress,
    actionIssueOAuthAccountConnectionAuthorizationURL,
    authSessionToken,
    oauthAccountConnectionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { oauthAccountConnectionSession } = validated

  const provider = getOAuthProvider(server, oauthAccountConnectionSession.provider)

  if (provider === null) {
    return { errorCode: "oauth_provider_not_found" }
  }

  let state: string
  let codeVerifier: string

  try {
    ;({ state, codeVerifier } = await issueOAuthAccountConnectionSessionState(
      server,
      oauthAccountConnectionSession.id
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueOAuthAccountConnectionAuthorizationURL,
      `failed to issue oauth account connection session state: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const authorizationURL = createAuthorizationURL(
    server,
    oauthAccountConnectionSession.provider,
    provider,
    state,
    codeVerifier
  )

  return { values: { authorizationURL } }
}

export async function startOAuthAccountDisconnectionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  oauthAccountId: string
): Promise<ActionResult<"start_oauth_account_disconnection">> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionStartOAuthAccountDisconnection,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let oauthAccount

  try {
    oauthAccount = await getOAuthAccount(server, oauthAccountId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "oauth_account_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartOAuthAccountDisconnection,
      `failed to get oauth account: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (oauthAccount.userId !== authSession.userId) {
    return { errorCode: "oauth_account_not_found" }
  }

  let otherSigninMethodAvailable: boolean

  try {
    otherSigninMethodAvailable = await checkOtherSigninMethod(server, authSession.userId, {
      oauthAccountId: oauthAccount.id
    })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartOAuthAccountDisconnection,
      `failed to check other signin method: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!otherSigninMethodAvailable) {
    return { errorCode: "last_signin_method" }
  }

  let oauthAccountDisconnectionSession
  let oauthAccountDisconnectionSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      oauthAccountDisconnectionSession,
      oauthAccountDisconnectionSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createOAuthAccountDisconnectionSession(server, authSession.id, oauthAccount.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartOAuthAccountDisconnection,
      `failed to create oauth account disconnection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logOAuthAccountDisconnectionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    oauthAccountDisconnectionSession.id,
    oauthAccountDisconnectionSession.oauthAccountId,
    identityVerificationSession.id
  )

  const oauthAccountDisconnectionSessionToken = createSessionToken(
    oauthAccountDisconnectionSession.id,
    oauthAccountDisconnectionSessionSecret
  )

  const identityVerificationSessionToken = createSessionToken(
    identityVerificationSession.id,
    identityVerificationSessionSecret
  )

  return { values: { oauthAccountDisconnectionSessionToken, identityVerificationSessionToken } }
}

export async function cancelOAuthAccountDisconnectionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  oauthAccountDisconnectionSessionToken: string
): Promise<ActionResult<"cancel_oauth_account_disconnection">> {
  const validated = await validateActionOAuthAccountDisconnectionSession(
    server,
    requestId,
    clientIPAddress,
    actionCancelOAuthAccountDisconnection,
    authSessionToken,
    oauthAccountDisconnectionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { oauthAccountDisconnectionSession } = validated

  try {
    await deleteOAuthAccountDisconnectionSession(server, oauthAccountDisconnectionSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelOAuthAccountDisconnection,
      `failed to delete oauth account disconnection session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function confirmOAuthAccountDisconnectionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  oauthAccountDisconnectionSessionToken: string
): Promise<ActionResult<"confirm_oauth_account_disconnection">> {
  const validated = await validateActionOAuthAccountDisconnectionSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmOAuthAccountDisconnection,
    authSessionToken,
    oauthAccountDisconnectionSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, oauthAccountDisconnectionSession } = validated

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmOAuthAccountDisconnection,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let provider: string
  let label: string

  try {
    ;({ provider, label } = await completeOAuthAccountDisconnection(
      server,
      oauthAccountDisconnectionSession.id,
      authSession.userId,
      oauthAccountDisconnectionSession.oauthAccountId
    ))
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmOAuthAccountDisconnection,
      `failed to complete oauth account disconnection: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logOAuthAccountDisconnectionCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    oauthAccountDisconnectionSession.id,
    oauthAccountDisconnectionSession.oauthAccountId
  )

  if (user.emailAddress !== null) {
    try {
      await sendOAuthAccountDisconnectedNotificationEmail(
        server,
        user.emailAddress,
        provider,
        label
      )

      if (server.emails.sendOAuthAccountDisconnectedNotificationEmail) {
        logRequestEmail(
          server,
          requestId,
          clientIPAddress,
          user.emailAddress,
          emailTypeOAuthAccountDisconnectedNotification
        )
      }
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionConfirmOAuthAccountDisconnection,
        `failed to send oauth account disconnected notification email: ${String(error)}`
      )
    }
  }

  return { values: {} }
}
