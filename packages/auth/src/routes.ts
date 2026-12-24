import { decodeBase64 } from "@oslojs/encoding"
import {
  type ActionInputKey,
  type ActionName,
  type ActionValues as ActionValuesOf,
  type SessionTokenKey,
  actionAuthMethods,
  actionOptions,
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
  actionCancelAuthSessionDeletion,
  actionConfirmAuthSessionDeletion,
  actionStartAuthSessionDeletion,
  actionVerifyAuthSessionDeletionUserPassword,
  cancelAuthSessionDeletionAction,
  confirmAuthSessionDeletionAction,
  startAuthSessionDeletionAction,
  verifyAuthSessionDeletionUserPasswordAction
} from "./auth_session_deletion_actions"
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
  logActionSuccessResult,
  logRequestRejected
} from "./logging"
import {
  getActionSessionTokens,
  getAuthSessionId,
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
  signOutDeviceAuthSessionAction,
  switchAccountAction
} from "./device_auth_session_actions"
import { getRequestAuthSessionToken, InvalidAuthSessionTokenError } from "./auth_session"
import { InvalidActionValuesError } from "./errors"
import { handleOAuthCallback } from "./oauth_callback"
import { generateLongItemId } from "./random"
import { getClientIPAddressRateLimitKey } from "./ratelimit"
import { checkRemovedConfiguration } from "./removed_configuration"
import { isTemporarySessionToken } from "./session"
import {
  createServer,
  getClientIPAddress,
  getTrustedOrigin,
  isTrustedRequest,
  type Server,
  type SharedServer
} from "./server"

class ActionValues<A extends ActionName> {
  readonly sessionTokenKeys: SessionTokenKey[] = []
  private object: Record<string, unknown>
  private server: Server
  private pageAuthSessionId: string | undefined

  constructor(
    object: Record<string, unknown>,
    server: Server,
    pageAuthSessionId: string | undefined
  ) {
    this.object = object
    this.server = server
    this.pageAuthSessionId = pageAuthSessionId
  }

  private getOwn(key: string): unknown {
    return Object.hasOwn(this.object, key) ? this.object[key] : undefined
  }

  getSessionToken(key: keyof ActionValuesOf<A> & SessionTokenKey): string {
    if (key !== "authSessionToken") {
      this.sessionTokenKeys.push(key)
      const sessionToken = getServerCookie(this.server, sessionTokenCookieNames[key]) ?? ""

      // The next steps of a sign-in keep the choice made at the start.
      if (isTemporarySessionToken(sessionToken)) {
        this.server.rememberMe = false
      }

      return sessionToken
    }

    const authSessionToken = getRequestAuthSessionToken(this.server)

    // The page still shows another account, so none of the cookies are for this request.
    if (
      this.pageAuthSessionId !== undefined &&
      this.pageAuthSessionId !== getAuthSessionId(authSessionToken)
    ) {
      throw new InvalidAuthSessionTokenError()
    }

    this.sessionTokenKeys.push(key)
    return authSessionToken ?? ""
  }

  getSignOutAuthSessionId(): string | null {
    const authSessionId = this.getOwn("authSessionId")

    if (authSessionId === undefined) {
      return null
    }

    // Without account switching, this would sign out the wrong session.
    if (typeof authSessionId !== "string" || !this.server.accountSwitching) {
      throw new InvalidActionValuesError()
    }

    return authSessionId
  }

  getString(key: ActionInputKey<A>): string {
    const value = this.getOwn(key)

    if (typeof value !== "string") {
      throw new InvalidActionValuesError()
    }

    return value
  }

  getStringOrNull(key: ActionInputKey<A>): string | null {
    return this.getOwn(key) === null ? null : this.getString(key)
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

    throw new InvalidActionValuesError()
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

    throw new InvalidActionValuesError()
  }

  getTargetAuthSessionId(): string | null {
    const authSessionId = this.getOwn("authSessionId")
    const allOtherDevices = this.getOwn("allOtherDevices")

    if (typeof authSessionId === "string" && allOtherDevices === undefined) {
      return authSessionId
    }

    if (allOtherDevices === true && authSessionId === undefined) {
      return null
    }

    throw new InvalidActionValuesError()
  }

  getBoolean(key: ActionInputKey<A>): boolean {
    const value = this.getOwn(key)

    if (typeof value !== "boolean") {
      throw new InvalidActionValuesError()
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
      throw new InvalidActionValuesError()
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

  const callbackPath = `${shared.basePath}/callback/`

  if (path.startsWith(callbackPath) && request.method === "GET") {
    const server = await createServer(shared, request)
    const providerName = path.slice(callbackPath.length)
    return await handleOAuthCallback(server, request, requestId, clientIPAddress, providerName)
  }

  return new Response(null, { status: 404 })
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
  const authSessionId = Object.hasOwn(record, "authSessionId") ? record.authSessionId : undefined
  const values = Object.hasOwn(record, "values") ? record.values : undefined

  if (
    typeof action !== "string" ||
    (authSessionId !== undefined && typeof authSessionId !== "string") ||
    typeof values !== "object" ||
    values === null ||
    Array.isArray(values)
  ) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_request_body")
    return new Response(null, { status: 400 })
  }

  const { actionName, actionValues } = {
    actionName: action,
    actionValues: new ActionValues(values as Record<string, unknown>, server, authSessionId)
  } as ActionRequest

  if (!Object.hasOwn(actionAuthMethods, actionName)) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "unknown_action")
    return new Response(null, { status: 400 })
  }

  if (
    actionAuthMethods[actionName]?.some((authMethod) => server.enabledAuthMethods[authMethod]) ===
      false ||
    actionOptions[actionName]?.some((option) => server[option]) === false
  ) {
    logRequestRejected(server, requestId, clientIPAddress, 400, "disabled_action")
    return new Response(null, { status: 400 })
  }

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
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const username = actionValues.getString("username")

      result = await setUsernameAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        username
      )
    } else if (actionName === actionSignOut) {
      const authSessionId = actionValues.getSignOutAuthSessionId()
      const forgetDevice = actionValues.getBooleanOrDefault("forgetDevice", false)

      result =
        authSessionId === null
          ? await signOutAction(
              server,
              requestId,
              clientIPAddress,
              actionValues.getSessionToken("authSessionToken"),
              forgetDevice
            )
          : await signOutDeviceAuthSessionAction(
              server,
              requestId,
              clientIPAddress,
              authSessionId,
              forgetDevice
            )
    } else if (actionName === actionSignOutAllDevices) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      result = await signOutAllDevicesAction(server, requestId, clientIPAddress, authSessionToken)
    } else if (actionName === actionSwitchAccount) {
      const authSessionId = actionValues.getString("authSessionId")
      result = await switchAccountAction(server, requestId, clientIPAddress, authSessionId)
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
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await getWebauthnCredentialIdsAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelIdentityVerification) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await cancelIdentityVerificationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationPasskeyWebauthnSignature) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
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
        authSessionToken,
        identityVerificationSessionToken,
        webauthnCredentialId,
        webauthnAuthenticatorData,
        webauthnClientDataJSON,
        webauthnSignature
      )
    } else if (actionName === actionIssueIdentityVerificationEmailCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await issueIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionRevokeIdentityVerificationEmailCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await revokeIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationEmailCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const emailCode = actionValues.getString("emailCode")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await verifyIdentityVerificationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken,
        emailCode
      )
    } else if (actionName === actionIssueIdentityVerificationPhoneCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await issueIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionRevokeIdentityVerificationPhoneCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await revokeIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken
      )
    } else if (actionName === actionVerifyIdentityVerificationPhoneCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const phoneCode = actionValues.getString("phoneCode")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      result = await verifyIdentityVerificationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken,
        phoneCode
      )
    } else if (actionName === actionStartEmailAddressUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startEmailAddressUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelEmailAddressUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await cancelEmailAddressUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        emailAddressUpdateSessionToken
      )
    } else if (actionName === actionVerifyEmailAddressUpdateUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const password = actionValues.getString("password")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await verifyEmailAddressUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        emailAddressUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetEmailAddressUpdateNewEmailAddress) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const newEmailAddress = actionValues.getStringOrNull("newEmailAddress")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await setEmailAddressUpdateNewEmailAddressAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        emailAddressUpdateSessionToken,
        newEmailAddress
      )
    } else if (actionName === actionSendEmailAddressUpdateNewEmailAddressVerificationCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await sendEmailAddressUpdateNewEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        emailAddressUpdateSessionToken
      )
    } else if (actionName === actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      const emailAddressUpdateSessionToken = actionValues.getSessionToken(
        "emailAddressUpdateSessionToken"
      )

      result = await verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        emailAddressUpdateSessionToken,
        verificationCode
      )
    } else if (actionName === actionStartPhoneNumberUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startPhoneNumberUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelPhoneNumberUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await cancelPhoneNumberUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        phoneNumberUpdateSessionToken
      )
    } else if (actionName === actionVerifyPhoneNumberUpdateUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const password = actionValues.getString("password")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await verifyPhoneNumberUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        phoneNumberUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetPhoneNumberUpdateNewPhoneNumber) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const newPhoneNumber = actionValues.getStringOrNull("newPhoneNumber")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await setPhoneNumberUpdateNewPhoneNumberAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        phoneNumberUpdateSessionToken,
        newPhoneNumber
      )
    } else if (actionName === actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        phoneNumberUpdateSessionToken
      )
    } else if (actionName === actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const verificationCode = actionValues.getString("verificationCode")

      const phoneNumberUpdateSessionToken = actionValues.getSessionToken(
        "phoneNumberUpdateSessionToken"
      )

      result = await verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        phoneNumberUpdateSessionToken,
        verificationCode
      )
    } else if (actionName === actionStartPasskeyRegistration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startPasskeyRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelPasskeyRegistration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      result = await cancelPasskeyRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyRegistrationSessionToken
      )
    } else if (actionName === actionSetPasskeyRegistrationPasskeyWebauthnCredential) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      const webauthnAuthenticatorData = actionValues.getBase64("webauthnAuthenticatorData")
      const webauthnClientDataJSON = actionValues.getBase64("webauthnClientDataJSON")

      result = await setPasskeyRegistrationPasskeyWebauthnCredentialAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyRegistrationSessionToken,
        webauthnAuthenticatorData,
        webauthnClientDataJSON
      )
    } else if (actionName === actionSetPasskeyRegistrationPasskeyName) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyRegistrationSessionToken = actionValues.getSessionToken(
        "passkeyRegistrationSessionToken"
      )

      const passkeyName = actionValues.getString("passkeyName")

      result = await setPasskeyRegistrationPasskeyNameAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyRegistrationSessionToken,
        passkeyName
      )
    } else if (actionName === actionStartPasskeyDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passkeyId = actionValues.getString("passkeyId")

      result = await startPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyId
      )
    } else if (actionName === actionCancelPasskeyDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyDeletionSessionToken = actionValues.getSessionToken(
        "passkeyDeletionSessionToken"
      )

      result = await cancelPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyDeletionSessionToken
      )
    } else if (actionName === actionConfirmPasskeyDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyDeletionSessionToken = actionValues.getSessionToken(
        "passkeyDeletionSessionToken"
      )

      result = await confirmPasskeyDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyDeletionSessionToken
      )
    } else if (actionName === actionStartAuthSessionDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const targetAuthSessionId = actionValues.getTargetAuthSessionId()

      result = await startAuthSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        targetAuthSessionId
      )
    } else if (actionName === actionCancelAuthSessionDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const authSessionDeletionSessionToken = actionValues.getSessionToken(
        "authSessionDeletionSessionToken"
      )

      const authSessionDeletionSessionId = actionValues.getString("authSessionDeletionSessionId")

      result = await cancelAuthSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        authSessionDeletionSessionToken,
        authSessionDeletionSessionId
      )
    } else if (actionName === actionVerifyAuthSessionDeletionUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const authSessionDeletionSessionToken = actionValues.getSessionToken(
        "authSessionDeletionSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifyAuthSessionDeletionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        authSessionDeletionSessionToken,
        password
      )
    } else if (actionName === actionConfirmAuthSessionDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const authSessionDeletionSessionToken = actionValues.getSessionToken(
        "authSessionDeletionSessionToken"
      )

      const authSessionDeletionSessionId = actionValues.getString("authSessionDeletionSessionId")

      result = await confirmAuthSessionDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        authSessionDeletionSessionToken,
        authSessionDeletionSessionId
      )
    } else if (actionName === actionCancelApplicationAction) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const applicationActionSessionToken = actionValues.getSessionToken(
        "applicationActionSessionToken"
      )

      const operationId = actionValues.getString("operationId")

      result = await cancelApplicationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        applicationActionSessionToken,
        operationId
      )
    } else if (actionName === actionVerifyApplicationActionUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const applicationActionSessionToken = actionValues.getSessionToken(
        "applicationActionSessionToken"
      )

      const operationId = actionValues.getString("operationId")
      const password = actionValues.getString("password")

      result = await verifyApplicationActionUserPassword(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        applicationActionSessionToken,
        operationId,
        password
      )
    } else if (actionName === actionStartAccountDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startAccountDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelAccountDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      result = await cancelAccountDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        accountDeletionSessionToken
      )
    } else if (actionName === actionVerifyAccountDeletionUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifyAccountDeletionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        accountDeletionSessionToken,
        password
      )
    } else if (actionName === actionConfirmAccountDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const accountDeletionSessionToken = actionValues.getSessionToken(
        "accountDeletionSessionToken"
      )

      result = await confirmAccountDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        accountDeletionSessionToken
      )
    } else if (actionName === actionStartPasswordUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startPasswordUpdateSessionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelPasswordUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")

      result = await cancelPasswordUpdateSessionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passwordUpdateSessionToken
      )
    } else if (actionName === actionVerifyPasswordUpdateUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
      const password = actionValues.getString("password")

      result = await verifyPasswordUpdateSessionUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passwordUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetPasswordUpdateNewPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passwordUpdateSessionToken = actionValues.getSessionToken("passwordUpdateSessionToken")
      const newPassword = actionValues.getStringOrNull("newPassword")

      result = await setPasswordUpdateSessionNewPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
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
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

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
        authSessionToken,
        identityVerificationSessionToken,
        provider,
        redirectURL,
        errorURL
      )
    } else if (actionName === actionStartOAuthAccountConnection) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const provider = actionValues.getString("provider")
      const redirectURL = actionValues.getStringOrDefault("redirectURL", "/")
      const errorURL = actionValues.getStringOrDefault("errorURL", "/")

      result = await startOAuthAccountConnectionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        provider,
        redirectURL,
        errorURL
      )
    } else if (actionName === actionCancelOAuthAccountConnection) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountConnectionSessionToken"
      )

      result = await cancelOAuthAccountConnectionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        oauthAccountConnectionSessionToken
      )
    } else if (actionName === actionIssueOAuthAccountConnectionAuthorizationURL) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const oauthAccountConnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountConnectionSessionToken"
      )

      result = await issueOAuthAccountConnectionAuthorizationURLAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        oauthAccountConnectionSessionToken
      )
    } else if (actionName === actionStartOAuthAccountDisconnection) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const oauthAccountId = actionValues.getString("oauthAccountId")

      result = await startOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        oauthAccountId
      )
    } else if (actionName === actionCancelOAuthAccountDisconnection) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountDisconnectionSessionToken"
      )

      result = await cancelOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        oauthAccountDisconnectionSessionToken
      )
    } else if (actionName === actionConfirmOAuthAccountDisconnection) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const oauthAccountDisconnectionSessionToken = actionValues.getSessionToken(
        "oauthAccountDisconnectionSessionToken"
      )

      result = await confirmOAuthAccountDisconnectionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        oauthAccountDisconnectionSessionToken
      )
    } else if (actionName === actionStartUsernameUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startUsernameUpdateAction(server, requestId, clientIPAddress, authSessionToken)
    } else if (actionName === actionCancelUsernameUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")

      result = await cancelUsernameUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        usernameUpdateSessionToken
      )
    } else if (actionName === actionVerifyUsernameUpdateUserPassword) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
      const password = actionValues.getString("password")

      result = await verifyUsernameUpdateUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        usernameUpdateSessionToken,
        password
      )
    } else if (actionName === actionSetUsernameUpdateNewUsername) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const usernameUpdateSessionToken = actionValues.getSessionToken("usernameUpdateSessionToken")
      const newUsername = actionValues.getStringOrNull("newUsername")

      result = await setUsernameUpdateNewUsernameAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        usernameUpdateSessionToken,
        newUsername
      )
    } else if (actionName === actionRenamePasskey) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passkeyId = actionValues.getString("passkeyId")
      const passkeyName = actionValues.getString("passkeyName")

      result = await renamePasskeyAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyId,
        passkeyName
      )
    } else if (actionName === actionStartPasskeyOnlyUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const passkeyOnly = actionValues.getBoolean("passkeyOnly")

      result = await startPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyOnly
      )
    } else if (actionName === actionCancelPasskeyOnlyUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
        "passkeyOnlyUpdateSessionToken"
      )

      result = await cancelPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyOnlyUpdateSessionToken
      )
    } else if (actionName === actionConfirmPasskeyOnlyUpdate) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const passkeyOnlyUpdateSessionToken = actionValues.getSessionToken(
        "passkeyOnlyUpdateSessionToken"
      )

      result = await confirmPasskeyOnlyUpdateAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        passkeyOnlyUpdateSessionToken
      )
    } else if (actionName === actionStartRecoveryCodeGeneration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelRecoveryCodeGeneration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
        "recoveryCodeGenerationSessionToken"
      )

      result = await cancelRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        recoveryCodeGenerationSessionToken
      )
    } else if (actionName === actionConfirmRecoveryCodeGeneration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const recoveryCodeGenerationSessionToken = actionValues.getSessionToken(
        "recoveryCodeGenerationSessionToken"
      )

      result = await confirmRecoveryCodeGenerationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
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
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const password = actionValues.getString("password")

      result = await verifyIdentityVerificationUserPasswordAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken,
        password
      )
    } else if (actionName === actionVerifyIdentityVerificationTOTP) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const totp = actionValues.getString("totp")

      result = await verifyIdentityVerificationTOTPAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken,
        totp
      )
    } else if (actionName === actionVerifyIdentityVerificationRecoveryCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const identityVerificationSessionToken = actionValues.getSessionToken(
        "identityVerificationSessionToken"
      )

      const recoveryCode = actionValues.getString("recoveryCode")

      result = await verifyIdentityVerificationRecoveryCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        identityVerificationSessionToken,
        recoveryCode
      )
    } else if (actionName === actionStartTwoFactorRegistration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      result = await startTwoFactorRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken
      )
    } else if (actionName === actionCancelTwoFactorRegistration) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await cancelTwoFactorRegistrationAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationTOTPKey) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationTOTPKeyAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationEmailCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionIssueTwoFactorRegistrationPhoneCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      result = await issueTwoFactorRegistrationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationTOTP) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const totp = actionValues.getString("totp")

      result = await verifyTwoFactorRegistrationTOTPAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken,
        totp
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationEmailCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const emailCode = actionValues.getString("emailCode")

      result = await verifyTwoFactorRegistrationEmailCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken,
        emailCode
      )
    } else if (actionName === actionVerifyTwoFactorRegistrationPhoneCode) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorRegistrationSessionToken = actionValues.getSessionToken(
        "twoFactorRegistrationSessionToken"
      )

      const phoneCode = actionValues.getString("phoneCode")

      result = await verifyTwoFactorRegistrationPhoneCodeAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorRegistrationSessionToken,
        phoneCode
      )
    } else if (actionName === actionStartTwoFactorDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")
      const twoFactorMethod = actionValues.getString("twoFactorMethod")

      result = await startTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorMethod
      )
    } else if (actionName === actionCancelTwoFactorDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorDeletionSessionToken = actionValues.getSessionToken(
        "twoFactorDeletionSessionToken"
      )

      const twoFactorDeletionSessionId = actionValues.getString("twoFactorDeletionSessionId")

      result = await cancelTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
        twoFactorDeletionSessionToken,
        twoFactorDeletionSessionId
      )
    } else if (actionName === actionConfirmTwoFactorDeletion) {
      const authSessionToken = actionValues.getSessionToken("authSessionToken")

      const twoFactorDeletionSessionToken = actionValues.getSessionToken(
        "twoFactorDeletionSessionToken"
      )

      const twoFactorDeletionSessionId = actionValues.getString("twoFactorDeletionSessionId")

      result = await confirmTwoFactorDeletionAction(
        server,
        requestId,
        clientIPAddress,
        authSessionToken,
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
      logRequestRejected(server, requestId, clientIPAddress, 400, "invalid_action_values")
      return new Response(null, { status: 400 })
    }

    if (error instanceof InvalidAuthSessionTokenError) {
      result = { errorCode: "invalid_auth_session_token" }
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
