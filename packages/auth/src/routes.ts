import { decodeBase64 } from "@oslojs/encoding"
import {
  type ActionInputKey,
  type ActionName,
  type ActionValues as ActionValuesOf,
  type SessionTokenKey,
  actionAuthMethods,
  sessionTokenCookieNames,
  type AccountIdentifier,
  type UserIdentifier
} from "./action_definitions"
import {
  type ActionResult,
  actionCancelAccountDeletion,
  actionCancelEmailAddressUpdate,
  actionCancelEmailCodeSignin,
  actionCancelIdentityVerification,
  actionCancelPasskeyDeletion,
  actionCancelPasskeyRegistration,
  actionCancelPasskeySignin,
  actionCancelPasswordReset,
  actionCancelPasswordUpdate,
  actionCancelSignup,
  actionCompleteSignupWithoutPasskeyRegistration,
  actionConfirmAccountDeletion,
  actionConfirmPasskeyDeletion,
  actionGetWebauthnCredentialIds,
  actionIssueIdentityVerificationEmailCode,
  actionRevokeIdentityVerificationEmailCode,
  actionSendEmailAddressUpdateNewEmailAddressVerificationCode,
  actionSendSignupEmailAddressVerificationCode,
  actionSetEmailAddressUpdateNewEmailAddress,
  actionSetPasskeyRegistrationPasskeyName,
  actionSetPasskeyRegistrationPasskeyWebauthnCredential,
  actionSetPasswordResetNewPassword,
  actionSetPasswordUpdateNewPassword,
  actionSetSignupPasskeyName,
  actionSetSignupPasskeyWebauthnCredential,
  actionSetSignupPassword,
  actionSignIn,
  actionSignOut,
  actionSignOutAllDevices,
  actionStartAccountDeletion,
  actionStartEmailAddressUpdate,
  actionStartEmailCodeSignin,
  actionStartPasskeyDeletion,
  actionStartPasskeyRegistration,
  actionStartPasskeySignin,
  actionStartPasswordReset,
  actionStartPasswordUpdate,
  actionStartSignup,
  actionVerifyAccountDeletionUserPassword,
  actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode,
  actionVerifyEmailAddressUpdateUserPassword,
  actionVerifyEmailCodeSigninEmailCode,
  actionVerifyIdentityVerificationEmailCode,
  actionVerifyIdentityVerificationPasskeyWebauthnSignature,
  actionVerifyPasskeySigninWebauthnSignature,
  actionVerifyPasswordResetEmailCode,
  actionVerifyPasswordUpdateUserPassword,
  actionVerifySignupEmailAddressVerificationCode,
  cancelAccountDeletionAction,
  cancelEmailAddressUpdateAction,
  cancelEmailCodeSigninAction,
  cancelIdentityVerificationAction,
  cancelPasskeyDeletionAction,
  cancelPasskeyRegistrationAction,
  cancelPasskeySigninAction,
  cancelPasswordResetAction,
  cancelPasswordUpdateSessionAction,
  cancelSignupAction,
  completeSignupWithoutPasskeyRegistrationAction,
  confirmAccountDeletionAction,
  confirmPasskeyDeletionAction,
  getWebauthnCredentialIdsAction,
  issueIdentityVerificationEmailCodeAction,
  revokeIdentityVerificationEmailCodeAction,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  sendSignupEmailAddressVerificationCodeAction,
  setEmailAddressUpdateNewEmailAddressAction,
  setPasskeyRegistrationPasskeyNameAction,
  setPasskeyRegistrationPasskeyWebauthnCredentialAction,
  setPasswordResetNewPasswordAction,
  setPasswordUpdateSessionNewPasswordAction,
  setSignupPasskeyNameAction,
  setSignupPasskeyWebauthnCredentialAction,
  setSignupPasswordAction,
  signInAction,
  signOutAction,
  signOutAllDevicesAction,
  startAccountDeletionAction,
  startEmailAddressUpdateAction,
  startEmailCodeSigninAction,
  startPasskeyDeletionAction,
  startPasskeyRegistrationAction,
  startPasskeySigninAction,
  startPasswordResetAction,
  startPasswordUpdateSessionAction,
  startSignupAction,
  verifyAccountDeletionUserPasswordAction,
  verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  verifyEmailAddressUpdateUserPasswordAction,
  verifyEmailCodeSigninEmailCodeAction,
  verifyIdentityVerificationEmailCodeAction,
  verifyIdentityVerificationPasskeyWebauthnSignatureAction,
  verifyPasskeySigninWebauthnSignatureAction,
  verifyPasswordResetEmailCodeAction,
  verifyPasswordUpdateSessionUserPasswordAction,
  verifySignupEmailAddressVerificationCodeAction
} from "./actions"
import {
  actionCancelSessionDeletion,
  actionConfirmSessionDeletion,
  actionStartSessionDeletion,
  actionVerifySessionDeletionUserPassword,
  cancelSessionDeletionAction,
  confirmSessionDeletionAction,
  startSessionDeletionAction,
  verifySessionDeletionUserPasswordAction
} from "./session_deletion_actions"
import {
  actionCancelUsernameUpdate,
  actionSetUsernameUpdateNewUsername,
  actionStartUsernameUpdate,
  actionVerifyUsernameUpdateUserPassword,
  cancelUsernameUpdateAction,
  setUsernameUpdateNewUsernameAction,
  startUsernameUpdateAction,
  verifyUsernameUpdateUserPasswordAction
} from "./username_update_actions"
import {
  actionCancelPasskeyOnlyUpdate,
  actionConfirmPasskeyOnlyUpdate,
  actionRenamePasskey,
  actionStartPasskeyOnlyUpdate,
  cancelPasskeyOnlyUpdateAction,
  confirmPasskeyOnlyUpdateAction,
  renamePasskeyAction,
  startPasskeyOnlyUpdateAction
} from "./passkey_only_update_actions"
import {
  actionCancelRecoveryCodeGeneration,
  actionConfirmRecoveryCodeGeneration,
  actionStartRecoveryCodeGeneration,
  cancelRecoveryCodeGenerationAction,
  confirmRecoveryCodeGenerationAction,
  startRecoveryCodeGenerationAction
} from "./recovery_code_generation_actions"
import {
  actionCancelAccountRecovery,
  actionSetAccountRecoveryPasskeyName,
  actionSetAccountRecoveryPasskeyWebauthnCredential,
  actionStartAccountRecovery,
  actionVerifyAccountRecoveryPasskeyWebauthnSignature,
  cancelAccountRecoveryAction,
  setAccountRecoveryPasskeyNameAction,
  setAccountRecoveryPasskeyWebauthnCredentialAction,
  startAccountRecoveryAction,
  verifyAccountRecoveryPasskeyWebauthnSignatureAction
} from "./account_recovery_actions"
import {
  actionCancelTwoFactorVerification,
  actionIssueTwoFactorVerificationEmailCode,
  actionIssueTwoFactorVerificationPhoneCode,
  actionVerifyTwoFactorVerificationEmailCode,
  actionVerifyTwoFactorVerificationPhoneCode,
  actionVerifyTwoFactorVerificationTOTP,
  actionVerifyTwoFactorVerificationRecoveryCode,
  cancelTwoFactorVerificationAction,
  issueTwoFactorVerificationEmailCodeAction,
  issueTwoFactorVerificationPhoneCodeAction,
  verifyTwoFactorVerificationEmailCodeAction,
  verifyTwoFactorVerificationPhoneCodeAction,
  verifyTwoFactorVerificationTOTPAction,
  verifyTwoFactorVerificationRecoveryCodeAction
} from "./two_factor_verification_actions"
import {
  actionVerifyIdentityVerificationUserPassword,
  actionVerifyIdentityVerificationTOTP,
  actionVerifyIdentityVerificationRecoveryCode,
  verifyIdentityVerificationUserPasswordAction,
  verifyIdentityVerificationTOTPAction,
  verifyIdentityVerificationRecoveryCodeAction
} from "./two_factor_identity_verification_actions"
import {
  actionStartTwoFactorRegistration,
  actionCancelTwoFactorRegistration,
  actionIssueTwoFactorRegistrationTOTPKey,
  actionIssueTwoFactorRegistrationEmailCode,
  actionIssueTwoFactorRegistrationPhoneCode,
  actionVerifyTwoFactorRegistrationTOTP,
  actionVerifyTwoFactorRegistrationEmailCode,
  actionVerifyTwoFactorRegistrationPhoneCode,
  startTwoFactorRegistrationAction,
  cancelTwoFactorRegistrationAction,
  issueTwoFactorRegistrationTOTPKeyAction,
  issueTwoFactorRegistrationEmailCodeAction,
  issueTwoFactorRegistrationPhoneCodeAction,
  verifyTwoFactorRegistrationTOTPAction,
  verifyTwoFactorRegistrationEmailCodeAction,
  verifyTwoFactorRegistrationPhoneCodeAction
} from "./two_factor_registration_actions"
import {
  actionStartTwoFactorDeletion,
  actionCancelTwoFactorDeletion,
  actionConfirmTwoFactorDeletion,
  startTwoFactorDeletionAction,
  cancelTwoFactorDeletionAction,
  confirmTwoFactorDeletionAction
} from "./two_factor_deletion_actions"
import {
  actionCancelApplicationAction,
  actionVerifyApplicationActionUserPassword,
  cancelApplicationAction,
  verifyApplicationActionUserPassword
} from "./application_actions"
import {
  logActionErrorResult,
  logActionInternalError,
  logActionRejected,
  logActionSuccessResult,
  logRequestRejected,
  logRouteInternalError
} from "./logging"
import {
  getActionSessionTokens,
  getSessionId,
  getServerCookie,
  isSessionTokenKey,
  setSessionTokenCookies
} from "./cookies"
import {
  actionStartOAuthSignin,
  actionCancelOAuthSignin,
  actionIssueIdentityVerificationOAuthAuthorizationURL,
  actionStartOAuthAccountConnection,
  actionCancelOAuthAccountConnection,
  actionIssueOAuthAccountConnectionAuthorizationURL,
  actionStartOAuthAccountDisconnection,
  actionCancelOAuthAccountDisconnection,
  actionConfirmOAuthAccountDisconnection,
  startOAuthSigninAction,
  cancelOAuthSigninAction,
  issueIdentityVerificationOAuthAuthorizationURLAction,
  startOAuthAccountConnectionAction,
  cancelOAuthAccountConnectionAction,
  issueOAuthAccountConnectionAuthorizationURLAction,
  startOAuthAccountDisconnectionAction,
  cancelOAuthAccountDisconnectionAction,
  confirmOAuthAccountDisconnectionAction
} from "./oauth_actions"
import {
  actionSendSignupPhoneNumberVerificationCode,
  actionVerifySignupPhoneNumberVerificationCode,
  actionStartPhoneCodeSignin,
  actionCancelPhoneCodeSignin,
  actionVerifyPhoneCodeSigninPhoneCode,
  actionIssueIdentityVerificationPhoneCode,
  actionRevokeIdentityVerificationPhoneCode,
  actionVerifyIdentityVerificationPhoneCode,
  actionStartPhoneNumberUpdate,
  actionCancelPhoneNumberUpdate,
  actionVerifyPhoneNumberUpdateUserPassword,
  actionSetPhoneNumberUpdateNewPhoneNumber,
  actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode,
  actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
  actionVerifyPasswordResetPhoneCode,
  startPhoneNumberSignupAction,
  sendSignupPhoneNumberVerificationCodeAction,
  verifySignupPhoneNumberVerificationCodeAction,
  signInWithPhoneNumberAction,
  startPhoneCodeSigninAction,
  cancelPhoneCodeSigninAction,
  verifyPhoneCodeSigninPhoneCodeAction,
  issueIdentityVerificationPhoneCodeAction,
  revokeIdentityVerificationPhoneCodeAction,
  verifyIdentityVerificationPhoneCodeAction,
  startPhoneNumberUpdateAction,
  cancelPhoneNumberUpdateAction,
  verifyPhoneNumberUpdateUserPasswordAction,
  setPhoneNumberUpdateNewPhoneNumberAction,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction,
  verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction,
  startPhoneNumberPasswordResetAction,
  verifyPasswordResetPhoneCodeAction
} from "./phone_number_actions"
import {
  actionCheckUsernameAvailability,
  actionSetUsername,
  checkUsernameAvailabilityAction,
  setUsernameAction,
  signInWithUsernameAction,
  startUsernamePasswordResetAction
} from "./username_actions"
import {
  actionSignOutAllAccounts,
  actionSwitchAccount,
  signOutAllAccountsAction,
  signOutDeviceSessionAction,
  switchAccountAction
} from "./device_session_actions"
import { getRequestSessionToken, InvalidSessionTokenError } from "./session"
import { createOpenIDConfiguration, getJWKS, hasPublicJWKs } from "./session_jwt"
import { getDisabledReason } from "./disabled_action"
import { InvalidActionValuesError } from "./errors"
import { handleOAuthCallback } from "./oauth_callback"
import { generateLongItemId } from "./random"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { checkRemovedConfiguration } from "./removed_configuration"
import { isTemporarySessionToken } from "./session_token"
import {
  bindActionContext,
  createServer,
  getClientIPAddress,
  getTrustedOrigin,
  isTrustedRequest,
  type Server,
  type SharedServer
} from "./server"

function describeIdentifiers(options: {
  emailAddress: boolean
  phoneNumber: boolean
  username?: boolean
}): string {
  const identifiers = (["emailAddress", "phoneNumber", "username"] as const).filter(
    (identifier) => options[identifier]
  )

  return identifiers.length === 1
    ? `it takes only ${identifiers[0]}, as a string`
    : `it takes only one of ${identifiers.join(", ")}, as a string`
}

class ActionValues<A extends ActionName> {
  readonly sessionTokenKeys: SessionTokenKey[] = []
  private object: Record<string, unknown>
  private server: Server
  private pageSessionId: string | undefined

  constructor(object: Record<string, unknown>, server: Server, pageSessionId: string | undefined) {
    this.object = object
    this.server = server
    this.pageSessionId = pageSessionId
  }

  private getOwn(key: string): unknown {
    return Object.hasOwn(this.object, key) ? this.object[key] : undefined
  }

  getSessionToken(key: keyof ActionValuesOf<A> & SessionTokenKey): string {
    if (key !== "sessionToken") {
      this.sessionTokenKeys.push(key)
      const sessionToken = getServerCookie(this.server, sessionTokenCookieNames[key]) ?? ""

      // The next steps of a sign-in keep the choice made at the start.
      if (isTemporarySessionToken(sessionToken)) {
        this.server.rememberMe = false
      }

      return sessionToken
    }

    const sessionToken = getRequestSessionToken(this.server)

    // The page still shows another account, so none of the cookies are for this request.
    if (this.pageSessionId !== undefined && this.pageSessionId !== getSessionId(sessionToken)) {
      throw new InvalidSessionTokenError()
    }

    this.sessionTokenKeys.push(key)
    return sessionToken ?? ""
  }

  getSignOutSessionId(): string | null {
    const sessionId = this.getOwn("sessionId")

    if (sessionId === undefined) {
      return null
    }

    if (typeof sessionId !== "string") {
      throw new InvalidActionValuesError("sessionId must be a string")
    }

    // Without account switching, this would sign out the wrong session.
    if (!this.server.accountSwitching) {
      throw new InvalidActionValuesError(
        "sessionId needs session.accountSwitching set to true in createAuth"
      )
    }

    return sessionId
  }

  getString(key: ActionInputKey<A>): string {
    const value = this.getOwn(key)

    if (typeof value !== "string") {
      throw new InvalidActionValuesError(`${key} must be a string`)
    }

    return value
  }

  getStringOrNull(key: ActionInputKey<A>): string | null {
    const value = this.getOwn(key)

    if (value !== null && typeof value !== "string") {
      throw new InvalidActionValuesError(`${key} must be a string or null`)
    }

    return value
  }

  getStringOrDefault(key: ActionInputKey<A>, defaultValue: string): string {
    return this.getOwn(key) === undefined ? defaultValue : this.getString(key)
  }

  getUserIdentifier(options: { emailAddress: boolean; phoneNumber: boolean }): UserIdentifier {
    const emailAddress = this.getOwn("emailAddress")
    const phoneNumber = this.getOwn("phoneNumber")

    if (options.emailAddress && typeof emailAddress === "string" && phoneNumber === undefined) {
      return { emailAddress }
    }

    if (options.phoneNumber && typeof phoneNumber === "string" && emailAddress === undefined) {
      return { phoneNumber }
    }

    throw new InvalidActionValuesError(describeIdentifiers(options))
  }

  getAccountIdentifier(options: {
    emailAddress: boolean
    phoneNumber: boolean
    username: boolean
  }): AccountIdentifier {
    const emailAddress = this.getOwn("emailAddress")
    const phoneNumber = this.getOwn("phoneNumber")
    const username = this.getOwn("username")

    if (username === undefined) {
      return this.getUserIdentifier(options)
    }

    if (
      options.username &&
      typeof username === "string" &&
      emailAddress === undefined &&
      phoneNumber === undefined
    ) {
      return { username }
    }

    throw new InvalidActionValuesError(describeIdentifiers(options))
  }

  getTargetSessionId(): string | null {
    const sessionId = this.getOwn("sessionId")
    const allOtherDevices = this.getOwn("allOtherDevices")

    if (typeof sessionId === "string" && allOtherDevices === undefined) {
      return sessionId
    }

    if (allOtherDevices === true && sessionId === undefined) {
      return null
    }

    throw new InvalidActionValuesError("it needs either sessionId or allOtherDevices: true")
  }

  getBoolean(key: ActionInputKey<A>): boolean {
    const value = this.getOwn(key)

    if (typeof value !== "boolean") {
      throw new InvalidActionValuesError(`${key} must be true or false`)
    }

    return value
  }

  getBooleanOrDefault(key: ActionInputKey<A>, defaultValue: boolean): boolean {
    return this.getOwn(key) === undefined ? defaultValue : this.getBoolean(key)
  }

  getBase64(key: ActionInputKey<A>): Uint8Array {
    try {
      return decodeBase64(this.getString(key))
    } catch {
      throw new InvalidActionValuesError(`${key} must be a Base64 string`)
    }
  }
}

type ActionRequest = {
  [A in ActionName]: { actionName: A; actionValues: ActionValues<A> }
}[ActionName]

const maxBodySize = 1024 * 16

export async function handleRequest(shared: SharedServer, request: Request): Promise<Response> {
  const response = await route(shared, request)
  const trustedOrigin = getTrustedOrigin(shared, request)

  if (trustedOrigin !== null) {
    response.headers.set("Access-Control-Allow-Origin", trustedOrigin)
    response.headers.set("Access-Control-Allow-Headers", "Content-Type")
    response.headers.set("Access-Control-Allow-Credentials", "true")
  }

  if (shared.trustedOrigins.length > 0) {
    response.headers.set("Vary", "Origin")
  }

  response.headers.set("X-Content-Type-Options", "nosniff")
  response.headers.set("Referrer-Policy", "no-referrer")

  if (response.status !== 204) {
    if (!response.headers.has("Content-Security-Policy")) {
      response.headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    }

    if (!response.headers.has("Cache-Control")) {
      response.headers.set("Cache-Control", "no-cache, no-store, must-revalidate")
    }
  }

  return response
}

async function route(shared: SharedServer, request: Request): Promise<Response> {
  const requestId = generateLongItemId()
  const clientIPAddress = getClientIPAddress(shared, request)

  if (
    clientIPAddress !== "" &&
    !(await shared.requestRateLimit.consume(getClientIPAddressRateLimitKey(clientIPAddress)))
  ) {
    logRequestRejected(shared, requestId, clientIPAddress, 429, "rate_limited")
    return new Response(null, { status: 429 })
  }

  const url = new URL(request.url)

  const path =
    url.pathname.endsWith("/") && url.pathname !== "/" ? url.pathname.slice(0, -1) : url.pathname

  if (path === `${shared.basePath}/action` && request.method === "POST") {
    const server = await createServer(shared, request)
    return await actionRoute(server, request, requestId, clientIPAddress)
  }

  if (path === `${shared.basePath}/action` && request.method === "OPTIONS") {
    return new Response(null, { status: 204 })
  }

  if (request.method === "GET" && hasPublicJWKs(shared)) {
    if (path === `${shared.basePath}/jwks.json`) {
      return await publicJWKsRoute(shared, requestId, clientIPAddress)
    }

    if (path === `${shared.basePath}/.well-known/openid-configuration`) {
      const configuration = createOpenIDConfiguration(shared)

      return configuration === null
        ? new Response(null, { status: 404 })
        : Response.json(configuration)
    }
  }

  const callbackPath = `${shared.basePath}/callback/`

  if (path.startsWith(callbackPath) && request.method === "GET") {
    const server = await createServer(shared, request)
    const providerName = path.slice(callbackPath.length)
    return await handleOAuthCallback(server, request, requestId, clientIPAddress, providerName)
  }

  return new Response(null, { status: 404 })
}

async function publicJWKsRoute(
  shared: SharedServer,
  requestId: string,
  clientIPAddress: string
): Promise<Response> {
  try {
    return Response.json(await getJWKS(shared), {
      headers: { "Cache-Control": "public, max-age=300" }
    })
  } catch (error) {
    logRouteInternalError(shared, requestId, clientIPAddress, "jwks.json", String(error))
    return new Response(null, { status: 500 })
  }
}

async function readBody(request: Request): Promise<string> {
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const reader = request.body?.getReader()
  let text = ""
  let size = 0

  while (reader) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    size += value.byteLength

    if (size > maxBodySize) {
      await reader.cancel()
      throw new Error("request body too large")
    }

    text += decoder.decode(value, { stream: true })
  }

  return text + decoder.decode()
}

async function actionRoute(
  server: Server,
  request: Request,
  requestId: string,
  clientIPAddress: string
): Promise<Response> {
  if (!isTrustedRequest(server, request)) {
    logRequestRejected(server, requestId, clientIPAddress, 403, "untrusted_origin")
    return new Response(null, { status: 403 })
  }

  const contentTypeHeader = request.headers.get("Content-Type")

  if (contentTypeHeader === null) {
    logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
    return new Response(null, { status: 415 })
  }

  const [mediaType, ...parameters] = contentTypeHeader
    .split(";")
    .map((part) => part.trim().toLowerCase())

  if (mediaType !== "application/json") {
    logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
    return new Response(null, { status: 415 })
  }

  for (const parameter of parameters) {
    const [name, value] = parameter.split("=").map((part) => part.trim())

    if (name === "charset" && value?.replaceAll('"', "") !== "utf-8") {
      logRequestRejected(server, requestId, clientIPAddress, 415, "invalid_content_type")
      return new Response(null, { status: 415 })
    }
  }

  let body: unknown

  try {
    body = JSON.parse(await readBody(request))
  } catch {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  const record = body as Record<string, unknown>
  const action = Object.hasOwn(record, "action") ? record.action : undefined
  const sessionId = Object.hasOwn(record, "sessionId") ? record.sessionId : undefined
  const values = Object.hasOwn(record, "values") ? record.values : undefined

  if (
    typeof action !== "string" ||
    (sessionId !== undefined && typeof sessionId !== "string") ||
    typeof values !== "object" ||
    values === null ||
    Array.isArray(values)
  ) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  const { actionName, actionValues } = {
    actionName: action,
    actionValues: new ActionValues(values as Record<string, unknown>, server, sessionId)
  } as ActionRequest

  if (!Object.hasOwn(actionAuthMethods, actionName)) {
    logActionRejected(
      server,
      requestId,
      clientIPAddress,
      actionName,
      "unknown_action",
      "there's no action with that name"
    )

    return new Response(null, { status: 400 })
  }

  const disabledReason = getDisabledReason(server, actionName)

  if (disabledReason !== null) {
    logActionRejected(
      server,
      requestId,
      clientIPAddress,
      actionName,
      "disabled_action",
      disabledReason
    )

    return new Response(null, { status: 400 })
  }

  bindActionContext(server, { requestId, clientIPAddress, actionName })
  let result: ActionResult

  try {
    await checkRemovedConfiguration(server)

    if (actionName === actionStartSignup) {
      const { emailAddress, phoneNumber } = actionValues.getUserIdentifier({
        emailAddress: server.signupEmailAddress,
        phoneNumber: server.signupPhoneNumber
      })

      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      result =
        phoneNumber === undefined
          ? await startSignupAction(server, requestId, clientIPAddress, emailAddress)
          : await startPhoneNumberSignupAction(server, requestId, clientIPAddress, phoneNumber)
    } else if (actionName === actionCancelSignup) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      result = await cancelSignupAction(server, requestId, clientIPAddress, signupSessionToken)
    } else if (actionName === actionSendSignupEmailAddressVerificationCode) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

      result = await sendSignupEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken
      )
    } else if (actionName === actionVerifySignupEmailAddressVerificationCode) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      result = await verifySignupEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken,
        verificationCode
      )
    } else if (actionName === actionSendSignupPhoneNumberVerificationCode) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

      result = await sendSignupPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken
      )
    } else if (actionName === actionVerifySignupPhoneNumberVerificationCode) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      result = await verifySignupPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken,
        verificationCode
      )
    } else if (actionName === actionSetSignupPassword) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      const password = actionValues.getString("password")

      result = await setSignupPasswordAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken,
        password
      )
    } else if (actionName === actionCompleteSignupWithoutPasskeyRegistration) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")

      result = await completeSignupWithoutPasskeyRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken
      )
    } else if (actionName === actionSetSignupPasskeyWebauthnCredential) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

      result = await setSignupPasskeyWebauthnCredentialAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken,
        webauthnAuthenticatorData,
        webauthnClientDataJSON
      )
    } else if (actionName === actionSetSignupPasskeyName) {
      const signupSessionToken = actionValues.getSessionToken("signupSessionToken")
      const passkeyName = actionValues.getString("passkeyName")

      result = await setSignupPasskeyNameAction(
        server,
        requestId,
        clientIPAddress,
        signupSessionToken,
        passkeyName
      )
    } else if (actionName === actionSignIn) {
      const identifier = actionValues.getAccountIdentifier(server)
      const password = actionValues.getString("password")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      if (identifier.username !== undefined) {
        result = await signInWithUsernameAction(
          server,
          requestId,
          clientIPAddress,
          identifier.username,
          password
        )
      } else if (identifier.phoneNumber !== undefined) {
        result = await signInWithPhoneNumberAction(
          server,
          requestId,
          clientIPAddress,
          identifier.phoneNumber,
          password
        )
      } else {
        result = await signInAction(
          server,
          requestId,
          clientIPAddress,
          identifier.emailAddress,
          password
        )
      }
    } else if (actionName === actionCheckUsernameAvailability) {
      const username = actionValues.getString("username")

      result = await checkUsernameAvailabilityAction(server, requestId, clientIPAddress, username)
    } else if (actionName === actionSetUsername) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const username = actionValues.getString("username")

      result = await setUsernameAction(server, requestId, clientIPAddress, sessionToken, username)
    } else if (actionName === actionSignOut) {
      const sessionId = actionValues.getSignOutSessionId()
      const forgetDevice = actionValues.getBooleanOrDefault("forgetDevice", false)

      result =
        sessionId === null
          ? await signOutAction(
              server,
              requestId,
              clientIPAddress,
              actionValues.getSessionToken("sessionToken"),
              forgetDevice
            )
          : await signOutDeviceSessionAction(
              server,
              requestId,
              clientIPAddress,
              sessionId,
              forgetDevice
            )
    } else if (actionName === actionSignOutAllDevices) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      result = await signOutAllDevicesAction(server, requestId, clientIPAddress, sessionToken)
    } else if (actionName === actionSwitchAccount) {
      const sessionId = actionValues.getString("sessionId")
      result = await switchAccountAction(server, requestId, clientIPAddress, sessionId)
    } else if (actionName === actionSignOutAllAccounts) {
      result = await signOutAllAccountsAction(server, requestId, clientIPAddress)
    } else if (actionName === actionStartEmailCodeSignin) {
      const emailAddress = actionValues.getString("emailAddress")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)
      result = await startEmailCodeSigninAction(server, requestId, clientIPAddress, emailAddress)
    } else if (actionName === actionCancelEmailCodeSignin) {
      const emailCodeSigninSessionToken = actionValues.getSessionToken(
        "emailCodeSigninSessionToken"
      )

      result = await cancelEmailCodeSigninAction(
        server,
        requestId,
        clientIPAddress,
        emailCodeSigninSessionToken
      )
    } else if (actionName === actionVerifyEmailCodeSigninEmailCode) {
      const emailCodeSigninSessionToken = actionValues.getSessionToken(
        "emailCodeSigninSessionToken"
      )

      const emailCode = actionValues.getString("emailCode")

      result = await verifyEmailCodeSigninEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        emailCodeSigninSessionToken,
        emailCode
      )
    } else if (actionName === actionStartPhoneCodeSignin) {
      const phoneNumber = actionValues.getString("phoneNumber")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)
      result = await startPhoneCodeSigninAction(server, requestId, clientIPAddress, phoneNumber)
    } else if (actionName === actionCancelPhoneCodeSignin) {
      const phoneCodeSigninSessionToken = actionValues.getSessionToken(
        "phoneCodeSigninSessionToken"
      )

      result = await cancelPhoneCodeSigninAction(
        server,
        requestId,
        clientIPAddress,
        phoneCodeSigninSessionToken
      )
    } else if (actionName === actionVerifyPhoneCodeSigninPhoneCode) {
      const phoneCodeSigninSessionToken = actionValues.getSessionToken(
        "phoneCodeSigninSessionToken"
      )

      const phoneCode = actionValues.getString("phoneCode")

      result = await verifyPhoneCodeSigninPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        phoneCodeSigninSessionToken,
        phoneCode
      )
    } else if (actionName === actionStartPasskeySignin) {
      result = await startPasskeySigninAction(server, requestId, clientIPAddress)
    } else if (actionName === actionCancelPasskeySignin) {
      const passkeySigninAttemptId = actionValues.getString("passkeySigninAttemptId")

      result = await cancelPasskeySigninAction(
        server,
        requestId,
        clientIPAddress,
        passkeySigninAttemptId
      )
    } else if (actionName === actionVerifyPasskeySigninWebauthnSignature) {
      const passkeySigninAttemptId = actionValues.getString("passkeySigninAttemptId")
      const webauthnCredentialId = actionValues.getBase64("webauthnCredentialId")
      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
      const webauthnSignature = actionValues.getBase64("webauthnSignature")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      result = await verifyPasskeySigninWebauthnSignatureAction(
        server,
        requestId,
        clientIPAddress,
        passkeySigninAttemptId,
        webauthnCredentialId,
        webauthnAuthenticatorData,
        webauthnClientDataJSON,
        webauthnSignature
      )
    } else if (actionName === actionGetWebauthnCredentialIds) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await getWebauthnCredentialIdsAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken
      )
    } else if (actionName === actionCancelIdentityVerification) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await cancelIdentityVerificationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationPasskeyWebauthnSignature) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const webauthnCredentialId = actionValues.getBase64("webauthnCredentialId")
      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
      const webauthnSignature = actionValues.getBase64("webauthnSignature")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await verifyIdentityVerificationPasskeyWebauthnSignatureAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        webauthnCredentialId,
        webauthnAuthenticatorData,
        webauthnClientDataJSON,
        webauthnSignature
      )
    } else if (actionName === actionIssueIdentityVerificationEmailCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await issueIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionRevokeIdentityVerificationEmailCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await revokeIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationEmailCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const emailCode = actionValues.getString("emailCode")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await verifyIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        emailCode
      )
    } else if (actionName === actionIssueIdentityVerificationPhoneCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await issueIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionRevokeIdentityVerificationPhoneCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await revokeIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationPhoneCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const phoneCode = actionValues.getString("phoneCode")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await verifyIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        phoneCode
      )
    } else if (actionName === actionStartEmailAddressUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startEmailAddressUpdateAction(server, requestId, clientIPAddress, sessionToken)
    } else if (actionName === actionCancelEmailAddressUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await cancelEmailAddressUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        emailAddressUpdateSessionToken
      )
    } else if (actionName === actionVerifyEmailAddressUpdateUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const password = actionValues.getString("password")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await verifyEmailAddressUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        emailAddressUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetEmailAddressUpdateNewEmailAddress) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const newEmailAddress = actionValues.getStringOrNull("newEmailAddress")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await setEmailAddressUpdateNewEmailAddressAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        emailAddressUpdateSessionToken,
        newEmailAddress
      )
    } else if (actionName === actionSendEmailAddressUpdateNewEmailAddressVerificationCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await sendEmailAddressUpdateNewEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        emailAddressUpdateSessionToken
      )
    } else if (actionName === actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        emailAddressUpdateSessionToken,
        verificationCode
      )
    } else if (actionName === actionStartPhoneNumberUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startPhoneNumberUpdateAction(server, requestId, clientIPAddress, sessionToken)
    } else if (actionName === actionCancelPhoneNumberUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await cancelPhoneNumberUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        phoneNumberUpdateSessionToken
      )
    } else if (actionName === actionVerifyPhoneNumberUpdateUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const password = actionValues.getString("password")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await verifyPhoneNumberUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        phoneNumberUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetPhoneNumberUpdateNewPhoneNumber) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const newPhoneNumber = actionValues.getStringOrNull("newPhoneNumber")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await setPhoneNumberUpdateNewPhoneNumberAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        phoneNumberUpdateSessionToken,
        newPhoneNumber
      )
    } else if (actionName === actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        phoneNumberUpdateSessionToken
      )
    } else if (actionName === actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        phoneNumberUpdateSessionToken,
        verificationCode
      )
    } else if (actionName === actionStartPasskeyRegistration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startPasskeyRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken
      )
    } else if (actionName === actionCancelPasskeyRegistration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      result = await cancelPasskeyRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyRegistrationSessionToken
      )
    } else if (actionName === actionSetPasskeyRegistrationPasskeyWebauthnCredential) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

      result = await setPasskeyRegistrationPasskeyWebauthnCredentialAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyRegistrationSessionToken,
        webauthnAuthenticatorData,
        webauthnClientDataJSON
      )
    } else if (actionName === actionSetPasskeyRegistrationPasskeyName) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      const passkeyName = actionValues.getString("passkeyName")

      result = await setPasskeyRegistrationPasskeyNameAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyRegistrationSessionToken,
        passkeyName
      )
    } else if (actionName === actionStartPasskeyDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passkeyId = actionValues.getString("passkeyId")

      result = await startPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyId
      )
    } else if (actionName === actionCancelPasskeyDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyDeletionSessionToken = actionValues.getSessionToken(
        "passkeyDeletionSessionToken"
      )

      result = await cancelPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyDeletionSessionToken
      )
    } else if (actionName === actionConfirmPasskeyDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyDeletionSessionToken = actionValues.getSessionToken(
        "passkeyDeletionSessionToken"
      )

      result = await confirmPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyDeletionSessionToken
      )
    } else if (actionName === actionStartSessionDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const targetSessionId = actionValues.getTargetSessionId()

      result = await startSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        targetSessionId
      )
    } else if (actionName === actionCancelSessionDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const sessionDeletionSessionToken = actionValues.getSessionToken(
        "sessionDeletionSessionToken"
      )

      const sessionDeletionSessionId = actionValues.getString("sessionDeletionSessionId")

      result = await cancelSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        sessionDeletionSessionToken,
        sessionDeletionSessionId
      )
    } else if (actionName === actionVerifySessionDeletionUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const sessionDeletionSessionToken = actionValues.getSessionToken(
        "sessionDeletionSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifySessionDeletionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        sessionDeletionSessionToken,
        password
      )
    } else if (actionName === actionConfirmSessionDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const sessionDeletionSessionToken = actionValues.getSessionToken(
        "sessionDeletionSessionToken"
      )

      const sessionDeletionSessionId = actionValues.getString("sessionDeletionSessionId")

      result = await confirmSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        sessionDeletionSessionToken,
        sessionDeletionSessionId
      )
    } else if (actionName === actionCancelApplicationAction) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const applicationActionSessionToken = actionValues.getSessionToken(
        "applicationActionSessionToken"
      )

      const operationId = actionValues.getString("operationId")

      result = await cancelApplicationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        applicationActionSessionToken,
        operationId
      )
    } else if (actionName === actionVerifyApplicationActionUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const applicationActionSessionToken = actionValues.getSessionToken(
        "applicationActionSessionToken"
      )

      const operationId = actionValues.getString("operationId")
      const password = actionValues.getString("password")

      result = await verifyApplicationActionUserPassword(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        applicationActionSessionToken,
        operationId,
        password
      )
    } else if (actionName === actionStartAccountDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startAccountDeletionAction(server, requestId, clientIPAddress, sessionToken)
    } else if (actionName === actionCancelAccountDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      result = await cancelAccountDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        accountDeletionSessionToken
      )
    } else if (actionName === actionVerifyAccountDeletionUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifyAccountDeletionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        accountDeletionSessionToken,
        password
      )
    } else if (actionName === actionConfirmAccountDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      result = await confirmAccountDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        accountDeletionSessionToken
      )
    } else if (actionName === actionStartPasswordUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startPasswordUpdateSessionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken
      )
    } else if (actionName === actionCancelPasswordUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")

      result = await cancelPasswordUpdateSessionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passwordUpdateSessionToken
      )
    } else if (actionName === actionVerifyPasswordUpdateUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
      const password = actionValues.getString("password")

      result = await verifyPasswordUpdateSessionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passwordUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetPasswordUpdateNewPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
      const newPassword = actionValues.getStringOrNull("newPassword")

      result = await setPasswordUpdateSessionNewPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passwordUpdateSessionToken,
        newPassword
      )
    } else if (actionName === actionStartPasswordReset) {
      const identifier = actionValues.getAccountIdentifier({
        emailAddress: server.passwordResetEmailCode,
        phoneNumber: server.passwordResetPhoneCode,
        username: server.username
      })

      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      if (identifier.username !== undefined) {
        result = await startUsernamePasswordResetAction(
          server,
          requestId,
          clientIPAddress,
          identifier.username
        )
      } else if (identifier.phoneNumber !== undefined) {
        result = await startPhoneNumberPasswordResetAction(
          server,
          requestId,
          clientIPAddress,
          identifier.phoneNumber
        )
      } else {
        result = await startPasswordResetAction(
          server,
          requestId,
          clientIPAddress,
          identifier.emailAddress
        )
      }
    } else if (actionName === actionCancelPasswordReset) {
      const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")

      result = await cancelPasswordResetAction(
        server,
        requestId,
        clientIPAddress,
        passwordResetSessionToken
      )
    } else if (actionName === actionVerifyPasswordResetEmailCode) {
      const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
      const emailCode = actionValues.getString("emailCode")

      result = await verifyPasswordResetEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        passwordResetSessionToken,
        emailCode
      )
    } else if (actionName === actionVerifyPasswordResetPhoneCode) {
      const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
      const phoneCode = actionValues.getString("phoneCode")

      result = await verifyPasswordResetPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        passwordResetSessionToken,
        phoneCode
      )
    } else if (actionName === actionSetPasswordResetNewPassword) {
      const passwordResetSessionToken = actionValues.getSessionToken("passwordResetSessionToken")
      const newPassword = actionValues.getString("newPassword")

      result = await setPasswordResetNewPasswordAction(
        server,
        requestId,
        clientIPAddress,
        passwordResetSessionToken,
        newPassword
      )
    } else if (actionName === actionStartOAuthSignin) {
      const provider = actionValues.getString("provider")
      const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
      const errorURL = actionValues.getStringOrDefault("errorURL", "/")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      result = await startOAuthSigninAction(
        server,
        requestId,
        clientIPAddress,
        provider,
        redirectURL,
        errorURL
      )
    } else if (actionName === actionCancelOAuthSignin) {
      const oauthSigninSessionToken = actionValues.getSessionToken("oauthSigninSessionToken")

      result = await cancelOAuthSigninAction(
        server,
        requestId,
        clientIPAddress,
        oauthSigninSessionToken
      )
    } else if (actionName === actionIssueIdentityVerificationOAuthAuthorizationURL) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const provider = actionValues.getString("provider")
      const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
      const errorURL = actionValues.getStringOrDefault("errorURL", "/")

      result = await issueIdentityVerificationOAuthAuthorizationURLAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        provider,
        redirectURL,
        errorURL
      )
    } else if (actionName === actionStartOAuthAccountConnection) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const provider = actionValues.getString("provider")
      const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
      const errorURL = actionValues.getStringOrDefault("errorURL", "/")

      result = await startOAuthAccountConnectionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        provider,
        redirectURL,
        errorURL
      )
    } else if (actionName === actionCancelOAuthAccountConnection) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountConnectionSessionToken"
      )

      result = await cancelOAuthAccountConnectionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        oauthAccountConnectionSessionToken
      )
    } else if (actionName === actionIssueOAuthAccountConnectionAuthorizationURL) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountConnectionSessionToken"
      )

      result = await issueOAuthAccountConnectionAuthorizationURLAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        oauthAccountConnectionSessionToken
      )
    } else if (actionName === actionStartOAuthAccountDisconnection) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const oauthAccountId = actionValues.getString("oauthAccountId")

      result = await startOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        oauthAccountId
      )
    } else if (actionName === actionCancelOAuthAccountDisconnection) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountDisconnectionSessionToken"
      )

      result = await cancelOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        oauthAccountDisconnectionSessionToken
      )
    } else if (actionName === actionConfirmOAuthAccountDisconnection) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountDisconnectionSessionToken"
      )

      result = await confirmOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        oauthAccountDisconnectionSessionToken
      )
    } else if (actionName === actionStartUsernameUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startUsernameUpdateAction(server, requestId, clientIPAddress, sessionToken)
    } else if (actionName === actionCancelUsernameUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")

      result = await cancelUsernameUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        usernameUpdateSessionToken
      )
    } else if (actionName === actionVerifyUsernameUpdateUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
      const password = actionValues.getString("password")

      result = await verifyUsernameUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        usernameUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetUsernameUpdateNewUsername) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
      const newUsername = actionValues.getStringOrNull("newUsername")

      result = await setUsernameUpdateNewUsernameAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        usernameUpdateSessionToken,
        newUsername
      )
    } else if (actionName === actionRenamePasskey) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passkeyId = actionValues.getString("passkeyId")
      const passkeyName = actionValues.getString("passkeyName")

      result = await renamePasskeyAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyId,
        passkeyName
      )
    } else if (actionName === actionStartPasskeyOnlyUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const passkeyOnly = actionValues.getBoolean("passkeyOnly")

      result = await startPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyOnly
      )
    } else if (actionName === actionCancelPasskeyOnlyUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
        "passkeyOnlyUpdateSessionToken"
      )

      result = await cancelPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyOnlyUpdateSessionToken
      )
    } else if (actionName === actionConfirmPasskeyOnlyUpdate) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
        "passkeyOnlyUpdateSessionToken"
      )

      result = await confirmPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        passkeyOnlyUpdateSessionToken
      )
    } else if (actionName === actionStartRecoveryCodeGeneration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken
      )
    } else if (actionName === actionCancelRecoveryCodeGeneration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
        "recoveryCodeGenerationSessionToken"
      )

      result = await cancelRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        recoveryCodeGenerationSessionToken
      )
    } else if (actionName === actionConfirmRecoveryCodeGeneration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
        "recoveryCodeGenerationSessionToken"
      )

      result = await confirmRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        recoveryCodeGenerationSessionToken
      )
    } else if (actionName === actionStartAccountRecovery) {
      const recoveryCode = actionValues.getString("recoveryCode")
      server.rememberMe = actionValues.getBooleanOrDefault("rememberMe", true)

      result = await startAccountRecoveryAction(server, requestId, clientIPAddress, recoveryCode)
    } else if (actionName === actionCancelAccountRecovery) {
      const accountRecoverySessionToken = actionValues.getSessionToken(
        "accountRecoverySessionToken"
      )

      result = await cancelAccountRecoveryAction(
        server,
        requestId,
        clientIPAddress,
        accountRecoverySessionToken
      )
    } else if (actionName === actionSetAccountRecoveryPasskeyWebauthnCredential) {
      const accountRecoverySessionToken = actionValues.getSessionToken(
        "accountRecoverySessionToken"
      )

      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

      result = await setAccountRecoveryPasskeyWebauthnCredentialAction(
        server,
        requestId,
        clientIPAddress,
        accountRecoverySessionToken,
        webauthnAuthenticatorData,
        webauthnClientDataJSON
      )
    } else if (actionName === actionVerifyAccountRecoveryPasskeyWebauthnSignature) {
      const accountRecoverySessionToken = actionValues.getSessionToken(
        "accountRecoverySessionToken"
      )

      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")
      const webauthnSignature = actionValues.getBase64("webauthnSignature")

      result = await verifyAccountRecoveryPasskeyWebauthnSignatureAction(
        server,
        requestId,
        clientIPAddress,
        accountRecoverySessionToken,
        webauthnAuthenticatorData,
        webauthnClientDataJSON,
        webauthnSignature
      )
    } else if (actionName === actionSetAccountRecoveryPasskeyName) {
      const accountRecoverySessionToken = actionValues.getSessionToken(
        "accountRecoverySessionToken"
      )

      const passkeyName = actionValues.getString("passkeyName")

      result = await setAccountRecoveryPasskeyNameAction(
        server,
        requestId,
        clientIPAddress,
        accountRecoverySessionToken,
        passkeyName
      )
    } else if (actionName === actionCancelTwoFactorVerification) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      result = await cancelTwoFactorVerificationAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorVerificationEmailCode) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      result = await issueTwoFactorVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorVerificationPhoneCode) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      result = await issueTwoFactorVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken
      )
    } else if (actionName === actionVerifyTwoFactorVerificationEmailCode) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      const emailCode = actionValues.getString("emailCode")
      const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

      result = await verifyTwoFactorVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken,
        emailCode,
        rememberDevice
      )
    } else if (actionName === actionVerifyTwoFactorVerificationPhoneCode) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      const phoneCode = actionValues.getString("phoneCode")
      const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

      result = await verifyTwoFactorVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken,
        phoneCode,
        rememberDevice
      )
    } else if (actionName === actionVerifyTwoFactorVerificationTOTP) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      const totp = actionValues.getString("totp")
      const rememberDevice = actionValues.getBooleanOrDefault("rememberDevice", false)

      result = await verifyTwoFactorVerificationTOTPAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken,
        totp,
        rememberDevice
      )
    } else if (actionName === actionVerifyTwoFactorVerificationRecoveryCode) {
      const twoFactorVerificationSessionToken = actionValues.getSessionToken(
        "twoFactorVerificationSessionToken"
      )

      const recoveryCode = actionValues.getString("recoveryCode")

      result = await verifyTwoFactorVerificationRecoveryCodeAction(
        server,
        requestId,
        clientIPAddress,
        twoFactorVerificationSessionToken,
        recoveryCode
      )
    } else if (actionName === actionVerifyIdentityVerificationUserPassword) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifyIdentityVerificationUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        password
      )
    } else if (actionName === actionVerifyIdentityVerificationTOTP) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const totp = actionValues.getString("totp")

      result = await verifyIdentityVerificationTOTPAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        totp
      )
    } else if (actionName === actionVerifyIdentityVerificationRecoveryCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const recoveryCode = actionValues.getString("recoveryCode")

      result = await verifyIdentityVerificationRecoveryCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        identityVerificationSessionToken,
        recoveryCode
      )
    } else if (actionName === actionStartTwoFactorRegistration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      result = await startTwoFactorRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken
      )
    } else if (actionName === actionCancelTwoFactorRegistration) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await cancelTwoFactorRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationTOTPKey) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationTOTPKeyAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationEmailCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationPhoneCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationTOTP) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const totp = actionValues.getString("totp")

      result = await verifyTwoFactorRegistrationTOTPAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken,
        totp
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationEmailCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const emailCode = actionValues.getString("emailCode")

      result = await verifyTwoFactorRegistrationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken,
        emailCode
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationPhoneCode) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const phoneCode = actionValues.getString("phoneCode")

      result = await verifyTwoFactorRegistrationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorRegistrationSessionToken,
        phoneCode
      )
    } else if (actionName === actionStartTwoFactorDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")
      const twoFactorMethod = actionValues.getString("twoFactorMethod")

      result = await startTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorMethod
      )
    } else if (actionName === actionCancelTwoFactorDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorDeletionSessionToken = actionValues.getSessionToken(
        "twoFactorDeletionSessionToken"
      )

      const twoFactorDeletionSessionId = actionValues.getString("twoFactorDeletionSessionId")

      result = await cancelTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorDeletionSessionToken,
        twoFactorDeletionSessionId
      )
    } else if (actionName === actionConfirmTwoFactorDeletion) {
      const sessionToken = actionValues.getSessionToken("sessionToken")

      const twoFactorDeletionSessionToken = actionValues.getSessionToken(
        "twoFactorDeletionSessionToken"
      )

      const twoFactorDeletionSessionId = actionValues.getString("twoFactorDeletionSessionId")

      result = await confirmTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        sessionToken,
        twoFactorDeletionSessionToken,
        twoFactorDeletionSessionId
      )
    } else {
      actionName satisfies never
      logRequestRejected(server, requestId, clientIPAddress, 400, "unknown_action")
      return new Response(null, { status: 400 })
    }
  } catch (error) {
    if (error instanceof InvalidActionValuesError) {
      logActionRejected(
        server,
        requestId,
        clientIPAddress,
        actionName,
        "invalid_action_values",
        error.message
      )

      return new Response(null, { status: 400 })
    }

    if (error instanceof InvalidSessionTokenError) {
      result = { errorCode: "invalid_session_token" }
    } else {
      logActionInternalError(server, requestId, clientIPAddress, actionName, String(error))
      result = { errorCode: "unexpected_error" }
    }
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate"
  })

  await setSessionTokenCookies(
    server,
    requestId,
    clientIPAddress,
    actionName,
    headers,
    getActionSessionTokens(server, actionName, actionValues.sessionTokenKeys, result)
  )

  if ("errorCode" in result) {
    logActionErrorResult(server, requestId, clientIPAddress, actionName, result.errorCode)
    return new Response(JSON.stringify({ ok: false, requestId, errorCode: result.errorCode }), {
      status: 200,
      headers
    })
  }

  if (
    actionName === actionSignOut ||
    actionName === actionSignOutAllDevices ||
    actionName === actionSignOutAllAccounts ||
    actionName === actionConfirmAccountDeletion
  ) {
    headers.set("Clear-Site-Data", '"cache"')
  }

  logActionSuccessResult(server, requestId, clientIPAddress, actionName)

  const outputValues = Object.fromEntries(
    Object.entries(result.values).filter(([key]) => !isSessionTokenKey(key))
  )

  return new Response(JSON.stringify({ ok: true, requestId, values: outputValues }), {
    status: 200,
    headers
  })
}
