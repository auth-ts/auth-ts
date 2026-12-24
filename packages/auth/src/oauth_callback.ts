import type { OAuthCallbackErrorCode, SessionTokenKey } from "./action_definitions"
import {
  type AuthSession,
  getRequestAuthSessionToken,
  InvalidAuthSessionTokenError,
  validateAuthSessionToken
} from "./auth_session"
import { setSessionTokenCookies } from "./cookies"
import { constantTimeCompareStrings } from "./crypto"
import { isAccountLimitReached } from "./device_auth_session"
import { verifyAccountIdentifierEmailAddressPattern } from "./email_address"
import { notifySignedIn, sendOAuthAccountConnectedNotificationEmail } from "./emails"
import { ItemConflictError, ItemNotFoundError } from "./errors"
import {
  completeIdentityVerification,
  getIdentityVerificationMethodErrorCode,
  type IdentityVerificationSession,
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken
} from "./identity_verification"
import {
  consumeIdentityVerificationSessionOAuthState,
  getIdentityVerificationSessionOAuthAttempt,
  type IdentityVerificationOAuthAttempt,
  isIdentityVerificationOAuthAttemptExpired
} from "./identity_verification_oauth"
import { callOnSignin, callOnSignup, isSigninAllowed } from "./lifecycle"
import {
  emailTypeOAuthAccountConnectedNotification,
  logActionErrorResult,
  logActionInternalError,
  logActionSuccessResult,
  logRequestEmail
} from "./logging"
import {
  exchangeAuthorizationCode,
  getOAuthProvider,
  getProviderUser,
  type OAuthProvider,
  type OAuthUser
} from "./oauth"
import {
  getOAuthAccountByProviderUserId,
  type OAuthAccount,
  type ReencryptedRefreshToken,
  updateOAuthAccount
} from "./oauth_account"
import {
  completeOAuthAccountConnection,
  consumeOAuthAccountConnectionSessionState,
  deleteOAuthAccountConnectionSession,
  InvalidOAuthAccountConnectionSessionTokenError,
  type OAuthAccountConnectionSession,
  validateRequestOAuthAccountConnectionSessionToken
} from "./oauth_account_connection"
import {
  completeOAuthSignin,
  completeOAuthSigninWithAccountConnection,
  completeOAuthSigninWithSignup,
  consumeOAuthSigninSessionState,
  deleteOAuthSigninSession,
  InvalidOAuthSigninSessionTokenError,
  isOAuthSigninSessionStateExpired,
  type OAuthSigninSession,
  validateRequestOAuthSigninSessionToken
} from "./oauth_signin"
import {
  type EncryptedOAuthTokens,
  encryptOAuthTokens,
  reencryptOAuthToken
} from "./oauth_token_encryption"
import {
  logIdentityVerificationOAuthVerificationCompletedRequestEvent,
  logIdentityVerificationOAuthVerificationFailedRequestEvent,
  logOAuthAccountConnectionCompletedRequestEvent,
  logOAuthSigninCompletedRequestEvent,
  logOAuthSigninCompletedWithAccountConnectionRequestEvent,
  logOAuthSigninCompletedWithSignupRequestEvent
} from "./request_events"
import { checkRemovedConfiguration } from "./removed_configuration"
import type { Server } from "./server"
import { createSessionToken, isTemporarySessionToken } from "./session"
import { isSignupAllowed } from "./signup"
import { getUser, getUserByEmailAddress, type User } from "./user"

const routeOAuthCallback = "oauth_callback"

interface CallbackResult {
  errorCode?: OAuthCallbackErrorCode
  // Cookies to set, or to delete if the token is empty.
  sessionTokens: Partial<Record<SessionTokenKey, string>>
}

interface CallbackContext {
  server: Server
  requestId: string
  clientIPAddress: string
}

class OAuthCallbackError extends Error {
  readonly errorCode: OAuthCallbackErrorCode

  constructor(errorCode: OAuthCallbackErrorCode) {
    super(errorCode)
    this.errorCode = errorCode
  }
}

export async function handleOAuthCallback(
  server: Server,
  request: Request,
  requestId: string,
  clientIPAddress: string,
  encodedProviderName: string
): Promise<Response> {
  const context: CallbackContext = { server, requestId, clientIPAddress }
  let providerName: string

  try {
    providerName = decodeURIComponent(encodedProviderName)
  } catch {
    return new Response(null, { status: 404 })
  }

  const provider = getOAuthProvider(server, providerName)

  if (provider === null) {
    return new Response(null, { status: 404 })
  }

  const params = new URL(request.url).searchParams

  if (params.getAll("state").length > 1) {
    return await redirect(context, "/", { errorCode: "invalid_state", sessionTokens: {} })
  }

  const state = params.get("state") ?? ""

  // Only the browser that started has the session, and only the provider's redirect has the state.
  const matches = (session: { provider: string; state: string | null }) =>
    session.provider === providerName &&
    session.state !== null &&
    constantTimeCompareStrings(state, session.state)

  let oauthSignin: Awaited<ReturnType<typeof getRequestOAuthSigninSession>>
  let oauthAccountConnectionSession: OAuthAccountConnectionSession | null
  let identityVerification: Awaited<ReturnType<typeof getRequestIdentityVerificationSession>>

  try {
    await checkRemovedConfiguration(server)
    oauthSignin = await getRequestOAuthSigninSession(server, request)
    oauthAccountConnectionSession = await getRequestOAuthAccountConnectionSession(server, request)
    identityVerification = await getRequestIdentityVerificationSession(server, request)
  } catch (error) {
    logCallbackError(context, String(error))
    return await redirect(context, "/", { errorCode: "unexpected_error", sessionTokens: {} })
  }

  if (oauthSignin !== null && matches(oauthSignin.oauthSigninSession)) {
    const { oauthSigninSession, oauthSigninSessionToken } = oauthSignin
    const { redirectURL, errorURL } = oauthSigninSession
    server.rememberMe = !isTemporarySessionToken(oauthSigninSessionToken)
    const result = await completeSignin(context, params, provider, oauthSigninSession)
    return await redirect(context, result.errorCode === undefined ? redirectURL : errorURL, result)
  }

  if (oauthAccountConnectionSession !== null && matches(oauthAccountConnectionSession)) {
    const { redirectURL, errorURL } = oauthAccountConnectionSession

    const result = await completeAccountConnection(
      context,
      params,
      provider,
      oauthAccountConnectionSession
    )

    return await redirect(context, result.errorCode === undefined ? redirectURL : errorURL, result)
  }

  if (identityVerification !== null && matches(identityVerification.attempt)) {
    const { identityVerificationSession, attempt } = identityVerification

    const result = await completeOAuthIdentityVerification(
      context,
      params,
      provider,
      identityVerificationSession,
      attempt
    )

    return await redirect(
      context,
      result.errorCode === undefined ? attempt.redirectURL : attempt.errorURL,
      result
    )
  }

  return await redirect(context, "/", { errorCode: "invalid_state", sessionTokens: {} })
}

async function getRequestOAuthSigninSession(
  server: Server,
  request: Request
): Promise<{ oauthSigninSession: OAuthSigninSession; oauthSigninSessionToken: string } | null> {
  try {
    return await validateRequestOAuthSigninSessionToken(server, request)
  } catch (error) {
    if (error instanceof InvalidOAuthSigninSessionTokenError) {
      return null
    }

    throw error
  }
}

async function getRequestOAuthAccountConnectionSession(
  server: Server,
  request: Request
): Promise<OAuthAccountConnectionSession | null> {
  try {
    const { oauthAccountConnectionSession } =
      await validateRequestOAuthAccountConnectionSessionToken(server, request)

    return oauthAccountConnectionSession
  } catch (error) {
    if (error instanceof InvalidOAuthAccountConnectionSessionTokenError) {
      return null
    }

    throw error
  }
}

async function getRequestIdentityVerificationSession(
  server: Server,
  request: Request
): Promise<{
  identityVerificationSession: IdentityVerificationSession
  attempt: IdentityVerificationOAuthAttempt
} | null> {
  try {
    const { identityVerificationSession } = await validateRequestIdentityVerificationSessionToken(
      server,
      request
    )

    const attempt = await getIdentityVerificationSessionOAuthAttempt(
      server,
      identityVerificationSession.id
    )

    return { identityVerificationSession, attempt }
  } catch (error) {
    if (
      error instanceof InvalidIdentityVerificationSessionTokenError ||
      error instanceof ItemNotFoundError
    ) {
      return null
    }

    throw error
  }
}

async function completeSignin(
  context: CallbackContext,
  params: URLSearchParams,
  provider: OAuthProvider,
  oauthSigninSession: OAuthSigninSession
): Promise<CallbackResult> {
  const { server } = context

  try {
    await consumeOAuthSigninSessionState(server, oauthSigninSession.id, oauthSigninSession.state!)
  } catch (error) {
    return { errorCode: getErrorCode(context, error), sessionTokens: {} }
  }

  try {
    if (isOAuthSigninSessionStateExpired(oauthSigninSession)) {
      throw new OAuthCallbackError("invalid_state")
    }

    const { oauthUser, tokens } = await getProviderAccount(
      context,
      params,
      provider,
      oauthSigninSession.provider,
      oauthSigninSession.codeVerifier!
    )

    return await signIn(context, provider, oauthSigninSession, oauthUser, tokens)
  } catch (error) {
    const errorCode = getErrorCode(context, error)

    try {
      await deleteOAuthSigninSession(server, oauthSigninSession.id)
    } catch (deleteError) {
      if (!(deleteError instanceof ItemNotFoundError)) {
        logCallbackError(context, `failed to delete oauth signin session: ${String(deleteError)}`)
      }
    }

    return { errorCode, sessionTokens: { oauthSigninSessionToken: "" } }
  }
}

async function signIn(
  context: CallbackContext,
  provider: OAuthProvider,
  oauthSigninSession: OAuthSigninSession,
  oauthUser: OAuthUser,
  tokens: EncryptedOAuthTokens
): Promise<CallbackResult> {
  const { server, requestId, clientIPAddress } = context
  const { label, emailAddress, emailAddressVerified } = oauthUser

  const oauthAccount = await findOAuthAccount(server, oauthSigninSession.provider, oauthUser.id)

  if (oauthAccount !== null) {
    const user = await getUser(server, oauthAccount.userId)

    if (user.passkeyOnly) {
      throw new OAuthCallbackError("passkey_required")
    }

    await checkSigninAllowed(context, user.id)
    await checkAccountLimit(server, user.id)

    const retainedRefreshToken = await reencryptRetainedRefreshToken(
      server,
      provider,
      oauthAccount,
      tokens
    )

    const { authSession, authSessionSecret } = await completeOAuthSignin(
      server,
      oauthSigninSession.id,
      oauthAccount.id,
      oauthAccount.userId,
      oauthUser,
      tokens,
      retainedRefreshToken
    )

    logOAuthSigninCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      oauthSigninSession.id,
      oauthAccount.id,
      oauthAccount.userId,
      authSession.id
    )

    await notifySignedIn(server, requestId, clientIPAddress, routeOAuthCallback, user)

    await callOnSignin(
      server,
      requestId,
      clientIPAddress,
      routeOAuthCallback,
      user.id,
      authSession.id
    )

    return signedIn(authSession, authSessionSecret)
  }

  const usableEmailAddress =
    emailAddress !== null && verifyAccountIdentifierEmailAddressPattern(emailAddress)
      ? emailAddress
      : null

  const user =
    usableEmailAddress === null ? null : await findUserByEmailAddress(server, usableEmailAddress)

  if (user !== null && (!emailAddressVerified || provider.automaticLinking === false)) {
    throw new OAuthCallbackError("email_address_already_used")
  }

  if (user !== null && user.passkeyOnly) {
    throw new OAuthCallbackError("passkey_required")
  }

  if (user !== null) {
    await checkSigninAllowed(context, user.id)
  }

  await checkAccountLimit(server, user === null ? null : user.id)

  if (user !== null) {
    const { oauthAccountId, authSession, authSessionSecret } =
      await completeOAuthSigninWithAccountConnection(
        server,
        oauthSigninSession,
        user.id,
        oauthUser,
        tokens
      )

    logOAuthSigninCompletedWithAccountConnectionRequestEvent(
      server,
      requestId,
      clientIPAddress,
      oauthSigninSession.id,
      oauthAccountId,
      user.id,
      authSession.id
    )

    await notifyOAuthAccountConnected(context, user, oauthSigninSession.provider, label)
    await notifySignedIn(server, requestId, clientIPAddress, routeOAuthCallback, user)

    await callOnSignin(
      server,
      requestId,
      clientIPAddress,
      routeOAuthCallback,
      user.id,
      authSession.id
    )

    return signedIn(authSession, authSessionSecret)
  }

  const verifiedEmailAddress = emailAddressVerified ? usableEmailAddress : null
  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, {
      emailAddress: verifiedEmailAddress,
      provider: oauthSigninSession.provider,
      providerUserId: oauthUser.id
    })
  } catch (error) {
    logCallbackError(context, `failed to check if signup is allowed: ${String(error)}`)
    throw new OAuthCallbackError("unexpected_error")
  }

  if (!signupAllowed) {
    throw new OAuthCallbackError("signup_not_allowed")
  }

  const { oauthAccountId, authSession, authSessionSecret } = await completeOAuthSigninWithSignup(
    server,
    oauthSigninSession,
    verifiedEmailAddress,
    oauthUser,
    tokens
  )

  logOAuthSigninCompletedWithSignupRequestEvent(
    server,
    requestId,
    clientIPAddress,
    oauthSigninSession.id,
    oauthAccountId,
    authSession.userId,
    authSession.id
  )

  await callOnSignup(server, requestId, clientIPAddress, routeOAuthCallback, {
    id: authSession.userId,
    emailAddress: verifiedEmailAddress,
    phoneNumber: null
  })

  return signedIn(authSession, authSessionSecret)
}

async function checkAccountLimit(server: Server, userId: string | null): Promise<void> {
  if (await isAccountLimitReached(server, userId)) {
    throw new OAuthCallbackError("account_limit_reached")
  }
}

async function checkSigninAllowed(context: CallbackContext, userId: string): Promise<void> {
  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(context.server, userId)
  } catch (error) {
    logCallbackError(context, `failed to check if signin is allowed: ${String(error)}`)
    throw new OAuthCallbackError("unexpected_error")
  }

  if (!signinAllowed) {
    throw new OAuthCallbackError("signin_not_allowed")
  }
}

async function completeAccountConnection(
  context: CallbackContext,
  params: URLSearchParams,
  provider: OAuthProvider,
  oauthAccountConnectionSession: OAuthAccountConnectionSession
): Promise<CallbackResult> {
  const { server, requestId, clientIPAddress } = context
  const sessionTokens: CallbackResult["sessionTokens"] = { oauthAccountConnectionSessionToken: "" }

  try {
    await consumeOAuthAccountConnectionSessionState(
      server,
      oauthAccountConnectionSession.id,
      oauthAccountConnectionSession.state!
    )
  } catch (error) {
    return { errorCode: getErrorCode(context, error), sessionTokens: {} }
  }

  try {
    const authSession = await validateAuthSessionToken(
      server,
      getRequestAuthSessionToken(server) ?? ""
    )

    if (oauthAccountConnectionSession.authSessionId !== authSession.id) {
      throw new OAuthCallbackError("session_mismatch")
    }

    const { oauthUser, tokens } = await getProviderAccount(
      context,
      params,
      provider,
      oauthAccountConnectionSession.provider,
      oauthAccountConnectionSession.codeVerifier!
    )

    const existingOAuthAccount = await findOAuthAccount(
      server,
      oauthAccountConnectionSession.provider,
      oauthUser.id
    )

    if (existingOAuthAccount !== null) {
      if (existingOAuthAccount.userId !== authSession.userId) {
        throw new OAuthCallbackError("oauth_account_already_used")
      }

      await deleteOAuthAccountConnectionSession(server, oauthAccountConnectionSession.id)

      await updateOAuthAccount(
        server,
        existingOAuthAccount,
        oauthUser,
        tokens,
        await reencryptRetainedRefreshToken(server, provider, existingOAuthAccount, tokens)
      )

      return { sessionTokens }
    }

    const user = await getUser(server, authSession.userId)

    const oauthAccount = await completeOAuthAccountConnection(
      server,
      oauthAccountConnectionSession,
      authSession.userId,
      oauthUser,
      tokens
    )

    logOAuthAccountConnectionCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      oauthAccountConnectionSession.id,
      oauthAccount.id
    )

    await notifyOAuthAccountConnected(context, user, oauthAccount.provider, oauthAccount.label)
    return { sessionTokens }
  } catch (error) {
    const errorCode = getErrorCode(context, error)

    try {
      await deleteOAuthAccountConnectionSession(server, oauthAccountConnectionSession.id)
    } catch (deleteError) {
      if (!(deleteError instanceof ItemNotFoundError)) {
        logCallbackError(
          context,
          `failed to delete oauth account connection session: ${String(deleteError)}`
        )
      }
    }

    return { errorCode, sessionTokens }
  }
}

async function completeOAuthIdentityVerification(
  context: CallbackContext,
  params: URLSearchParams,
  provider: OAuthProvider,
  identityVerificationSession: IdentityVerificationSession,
  attempt: IdentityVerificationOAuthAttempt
): Promise<CallbackResult> {
  const { server, requestId, clientIPAddress } = context

  // The identity verification session is kept after an error, so the user can try again.
  try {
    await consumeIdentityVerificationSessionOAuthState(
      server,
      identityVerificationSession.id,
      attempt.state
    )

    if (isIdentityVerificationOAuthAttemptExpired(attempt)) {
      throw new OAuthCallbackError("invalid_state")
    }

    const authSession = await validateAuthSessionToken(
      server,
      getRequestAuthSessionToken(server) ?? ""
    )

    if (identityVerificationSession.authSessionId !== authSession.id) {
      throw new OAuthCallbackError("session_mismatch")
    }

    const methodErrorCode = getIdentityVerificationMethodErrorCode(
      await getUser(server, authSession.userId),
      identityVerificationSession.verifyingAction,
      "oauth"
    )

    if (methodErrorCode !== null) {
      throw new OAuthCallbackError(methodErrorCode)
    }

    const { oauthUser, tokens } = await getProviderAccount(
      context,
      params,
      provider,
      attempt.provider,
      attempt.codeVerifier
    )

    const oauthAccount = await findOAuthAccount(server, attempt.provider, oauthUser.id)

    if (oauthAccount === null || oauthAccount.userId !== authSession.userId) {
      logIdentityVerificationOAuthVerificationFailedRequestEvent(
        server,
        requestId,
        clientIPAddress,
        authSession.id,
        authSession.userId,
        identityVerificationSession.id,
        identityVerificationSession.verifyingAction,
        identityVerificationSession.verifyingActionId
      )

      throw new OAuthCallbackError("oauth_account_not_connected")
    }

    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction
    )

    // The user is verified by now, even if the new label and tokens can't be stored.
    try {
      await updateOAuthAccount(
        server,
        oauthAccount,
        oauthUser,
        tokens,
        await reencryptRetainedRefreshToken(server, provider, oauthAccount, tokens)
      )
    } catch (error) {
      logCallbackError(context, `failed to update oauth account: ${String(error)}`)
    }

    logIdentityVerificationOAuthVerificationCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      oauthAccount.id
    )

    return { sessionTokens: { identityVerificationSessionToken: "" } }
  } catch (error) {
    return { errorCode: getErrorCode(context, error), sessionTokens: {} }
  }
}

async function getProviderAccount(
  context: CallbackContext,
  params: URLSearchParams,
  provider: OAuthProvider,
  providerName: string,
  codeVerifier: string
): Promise<{ oauthUser: OAuthUser; tokens: EncryptedOAuthTokens }> {
  if (params.getAll("error").length > 1 || params.getAll("code").length > 1) {
    throw new Error("the provider returned duplicate query parameters")
  }

  const errorCode = params.get("error")

  if (errorCode === "access_denied") {
    throw new OAuthCallbackError("access_denied")
  }

  if (errorCode !== null) {
    throw new Error(`the provider returned the error '${errorCode}'`)
  }

  const authorizationCode = params.get("code")

  if (authorizationCode === null) {
    throw new Error("the provider returned no authorization code")
  }

  const tokens = await exchangeAuthorizationCode(
    context.server,
    providerName,
    provider,
    authorizationCode,
    codeVerifier
  )

  const oauthUser = await getProviderUser(provider, tokens.accessToken)

  return {
    oauthUser,
    tokens: await encryptOAuthTokens(provider, tokens, `${providerName}:${oauthUser.id}`)
  }
}

// Re-encrypts a stored refresh token under the current primary key when a repeat sign-in omits one.
async function reencryptRetainedRefreshToken(
  server: Server,
  provider: OAuthProvider,
  oauthAccount: OAuthAccount,
  tokens: EncryptedOAuthTokens
): Promise<ReencryptedRefreshToken | null> {
  if (tokens.refreshToken !== null) {
    return null
  }

  const record = await server.database.findOne("oauthAccount", {
    where: { id: oauthAccount.id },
    select: ["refreshToken"]
  })

  if (record === null || record.refreshToken === null) {
    return null
  }

  try {
    const current = await reencryptOAuthToken(
      provider,
      record.refreshToken,
      `${oauthAccount.provider}:${oauthAccount.providerUserId}`
    )

    return { previous: record.refreshToken, current }
  } catch {
    return null
  }
}

async function findOAuthAccount(
  server: Server,
  provider: string,
  providerUserId: string
): Promise<OAuthAccount | null> {
  try {
    return await getOAuthAccountByProviderUserId(server, provider, providerUserId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return null
    }

    throw error
  }
}

async function findUserByEmailAddress(server: Server, emailAddress: string): Promise<User | null> {
  try {
    return await getUserByEmailAddress(server, emailAddress)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return null
    }

    throw error
  }
}

async function notifyOAuthAccountConnected(
  context: CallbackContext,
  user: User,
  provider: string,
  label: string
): Promise<void> {
  const { server, requestId, clientIPAddress } = context

  if (user.emailAddress === null) {
    return
  }

  try {
    await sendOAuthAccountConnectedNotificationEmail(server, user.emailAddress, provider, label)

    if (server.emails.sendOAuthAccountConnectedNotificationEmail) {
      logRequestEmail(
        server,
        requestId,
        clientIPAddress,
        user.emailAddress,
        emailTypeOAuthAccountConnectedNotification
      )
    }
  } catch (error) {
    logCallbackError(
      context,
      `failed to send oauth account connected notification email: ${String(error)}`
    )
  }
}

function signedIn(authSession: AuthSession, authSessionSecret: Uint8Array): CallbackResult {
  return {
    sessionTokens: {
      oauthSigninSessionToken: "",
      authSessionToken: createSessionToken(authSession.id, authSessionSecret)
    }
  }
}

function getErrorCode(context: CallbackContext, error: unknown): OAuthCallbackErrorCode {
  if (error instanceof OAuthCallbackError) {
    return error.errorCode
  }

  if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
    return "conflict"
  }

  if (error instanceof InvalidAuthSessionTokenError) {
    return "invalid_auth_session_token"
  }

  logCallbackError(context, String(error))
  return "unexpected_error"
}

function logCallbackError(context: CallbackContext, errorMessage: string): void {
  const { server, requestId, clientIPAddress } = context
  logActionInternalError(server, requestId, clientIPAddress, routeOAuthCallback, errorMessage)
}

async function redirect(
  context: CallbackContext,
  location: string,
  result: CallbackResult
): Promise<Response> {
  const { server, requestId, clientIPAddress } = context
  const { errorCode, sessionTokens } = result
  const url = new URL(location, server.requestOrigin)

  if (errorCode === undefined) {
    logActionSuccessResult(server, requestId, clientIPAddress, routeOAuthCallback)
  } else {
    url.searchParams.set("error", errorCode)
    logActionErrorResult(server, requestId, clientIPAddress, routeOAuthCallback, errorCode)
  }

  const headers = new Headers({
    Location: url.href,
    "Cache-Control": "no-cache, no-store, must-revalidate"
  })

  await setSessionTokenCookies(
    server,
    requestId,
    clientIPAddress,
    routeOAuthCallback,
    headers,
    sessionTokens
  )

  return new Response(null, { status: 302, headers })
}
