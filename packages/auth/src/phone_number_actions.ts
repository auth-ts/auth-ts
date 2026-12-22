import {
  type ActionResult,
  actionSignIn,
  actionStartPasswordReset,
  actionStartSignup
} from "./actions"
import {
  type AuthSession,
  InvalidAuthSessionTokenError,
  createAuthSession,
  validateAuthSessionToken
} from "./auth_session"
import { constantTimeCompare } from "./crypto"
import { isAccountLimitReached } from "./device_auth_session"
import { notifySignedIn } from "./emails"
import {
  ItemConflictError,
  ItemNotFoundError,
  LastSigninMethodError,
  PhoneNumberNotSetError,
  PasskeyRequiredError
} from "./errors"
import {
  type IdentityVerificationSession,
  InvalidIdentityVerificationSessionTokenError,
  completeIdentityVerification,
  validateIdentityVerificationSessionToken,
  getIdentityVerificationMethodErrorCode,
  identityVerificationSessionVerifyingActionPhoneNumberUpdate
} from "./identity_verification"
import {
  getIdentityVerificationSessionUserPhoneNumber,
  issueIdentityVerificationSessionPhoneCode,
  revokeIdentityVerificationSessionPhoneCode
} from "./identity_verification_phone"
import { callOnSignin, isSigninAllowed } from "./lifecycle"
import {
  logActionInternalError,
  logRequestPhoneMessage,
  phoneMessageTypeIdentityVerificationPhoneCode,
  phoneMessageTypePasswordResetPhoneCode,
  phoneMessageTypePhoneNumberUpdateNewPhoneNumberVerificationCode,
  phoneMessageTypeSigninPhoneCode,
  phoneMessageTypeSignupPhoneNumberVerificationCode
} from "./logging"
import {
  InvalidPasswordResetTokenError,
  createPasswordResetFromUserPhoneNumber,
  getPasswordResetUserPhoneNumber,
  setPasswordResetSessionAsUserIdentityVerified,
  validatePasswordResetToken
} from "./password_reset"
import { hashPhoneCode, isPhoneCodeExpired } from "./phone_code"
import {
  InvalidPhoneCodeSigninSessionTokenError,
  completePhoneCodeSigninSession,
  createPhoneCodeSigninSessionFromUserPhoneNumber,
  deletePhoneCodeSigninSession,
  validatePhoneCodeSigninSessionToken
} from "./phone_code_signin"
import {
  consumePhoneMessageRateLimit,
  sendIdentityVerificationPhoneCode,
  sendPasswordResetPhoneCode,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode,
  sendSigninPhoneCode,
  sendSignupPhoneNumberVerificationCode
} from "./phone_messages"
import { startTwoFactorVerification } from "./two_factor_verification_actions"
import { verifyPhoneNumberPattern } from "./phone_number"
import {
  InvalidPhoneNumberUpdateSessionTokenError,
  type PhoneNumberUpdateSession,
  completePhoneNumberRemoval,
  completePhoneNumberUpdate,
  createPhoneNumberUpdateSession,
  deletePhoneNumberUpdateSession,
  replacePhoneNumberUpdateSessionNewPhoneNumberVerificationCode,
  setPhoneNumberUpdateAsUserIdentityVerified,
  setPhoneNumberUpdateSessionNewPhoneNumber,
  validatePhoneNumberUpdateSessionToken
} from "./phone_number_update"
import {
  logIdentityVerificationPhoneCodeIssuedRequestEvent,
  logIdentityVerificationPhoneCodeVerificationCompletedRequestEvent,
  logIdentityVerificationPhoneCodeVerificationFailedRequestEvent,
  logPasswordResetPhoneCodeVerificationFailedRequestEvent,
  logPasswordResetPhoneCodeVerifiedRequestEvent,
  logPhoneCodeSigninCompletedRequestEvent,
  logPhoneCodeSigninPhoneCodeVerificationFailedRequestEvent,
  logPhoneCodeSigninStartedRequestEvent,
  logPhoneNumberPasswordResetStartedRequestEvent,
  logPhoneNumberSignupStartedRequestEvent,
  logPhoneNumberRemovalCompletedRequestEvent,
  logPhoneNumberUpdateCompletedRequestEvent,
  logPhoneNumberUpdateNewPhoneNumberVerificationFailedRequestEvent,
  logPhoneNumberUpdateStartedRequestEvent,
  logPhoneNumberUpdateUserPasswordVerificationFailedRequestEvent,
  logPhoneNumberUpdateUserPasswordVerifiedRequestEvent,
  logSignedInRequestEvent,
  logSigninPasswordVerificationFailedRequestEvent,
  logSignupPhoneNumberVerificationFailedRequestEvent,
  logSignupPhoneNumberVerifiedRequestEvent
} from "./request_events"
import { type Server } from "./server"
import { type RememberedDevice, validateRequestRememberedDeviceToken } from "./remembered_device"
import { createSessionToken } from "./session"
import {
  InvalidSignupSessionTokenError,
  createPhoneNumberSignupSession,
  isSignupAllowed,
  replaceSignupSessionPhoneNumberVerificationCode,
  setSignupSessionAsPhoneNumberVerified,
  validateSignupSessionToken
} from "./signup"
import {
  checkUserPhoneNumberAvailability,
  getUser,
  getUserByPhoneNumber,
  hashUserPassword,
  type User
} from "./user"

export const actionSendSignupPhoneNumberVerificationCode =
  "send_signup_phone_number_verification_code"
export const actionVerifySignupPhoneNumberVerificationCode =
  "verify_signup_phone_number_verification_code"
export const actionStartPhoneCodeSignin = "start_phone_code_signin"
export const actionCancelPhoneCodeSignin = "cancel_phone_code_signin"
export const actionVerifyPhoneCodeSigninPhoneCode = "verify_phone_code_signin_phone_code"
export const actionIssueIdentityVerificationPhoneCode = "issue_identity_verification_phone_code"
export const actionRevokeIdentityVerificationPhoneCode = "revoke_identity_verification_phone_code"
export const actionVerifyIdentityVerificationPhoneCode = "verify_identity_verification_phone_code"
export const actionStartPhoneNumberUpdate = "start_phone_number_update"
export const actionCancelPhoneNumberUpdate = "cancel_phone_number_update"
export const actionVerifyPhoneNumberUpdateUserPassword = "verify_phone_number_update_user_password"
export const actionSetPhoneNumberUpdateNewPhoneNumber = "set_phone_number_update_new_phone_number"
export const actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode =
  "send_phone_number_update_new_phone_number_verification_code"
export const actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode =
  "verify_phone_number_update_new_phone_number_verification_code"
export const actionVerifyPasswordResetPhoneCode = "verify_password_reset_phone_code"

export async function startPhoneNumberSignupAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string
): Promise<ActionResult<"start_signup">> {
  if (!verifyPhoneNumberPattern(phoneNumber)) {
    return { errorCode: "invalid_phone_number" }
  }

  if (await isAccountLimitReached(server, null)) {
    return { errorCode: "account_limit_reached" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, { phoneNumber })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  let phoneNumberAvailable: boolean

  try {
    phoneNumberAvailable = await checkUserPhoneNumberAvailability(server, phoneNumber)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to check user phone number availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!phoneNumberAvailable) {
    return { errorCode: "phone_number_already_used" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.unverifiedPhoneNumberMessageRateLimit,
      phoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let signupSession
  let signupSessionSecret: Uint8Array
  let phoneNumberVerificationCode: string

  try {
    ;({ signupSession, signupSessionSecret, phoneNumberVerificationCode } =
      await createPhoneNumberSignupSession(server, phoneNumber))
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to create signup session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneNumberSignupStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.phoneNumber
  )

  try {
    await sendSignupPhoneNumberVerificationCode(
      server,
      signupSession.phoneNumber,
      phoneNumberVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartSignup,
      `failed to send signup phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    signupSession.phoneNumber,
    phoneMessageTypeSignupPhoneNumberVerificationCode
  )

  const signupSessionToken = createSessionToken(signupSession.id, signupSessionSecret)

  return { values: { signupSessionToken } }
}

export async function sendSignupPhoneNumberVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string
): Promise<ActionResult<"send_signup_phone_number_verification_code">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupPhoneNumberVerificationCode,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.phoneNumberVerified) {
    return { errorCode: "phone_number_already_verified" }
  }

  if (signupSession.phoneNumber === null) {
    return { errorCode: "phone_number_not_set" }
  }

  let signupAllowed: boolean

  try {
    signupAllowed = await isSignupAllowed(server, signupSession)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupPhoneNumberVerificationCode,
      `failed to check if signup is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signupAllowed) {
    return { errorCode: "signup_not_allowed" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.unverifiedPhoneNumberMessageRateLimit,
      signupSession.phoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let phoneNumberVerificationCode: string

  try {
    phoneNumberVerificationCode = await replaceSignupSessionPhoneNumberVerificationCode(
      server,
      signupSession.id
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupPhoneNumberVerificationCode,
      `failed to replace signup phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendSignupPhoneNumberVerificationCode(
      server,
      signupSession.phoneNumber,
      phoneNumberVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendSignupPhoneNumberVerificationCode,
      `failed to send signup phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    signupSession.phoneNumber,
    phoneMessageTypeSignupPhoneNumberVerificationCode
  )

  return { values: {} }
}

export async function verifySignupPhoneNumberVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  signupSessionToken: string,
  verificationCode: string
): Promise<ActionResult<"verify_signup_phone_number_verification_code">> {
  let signupSession

  try {
    signupSession = await validateSignupSessionToken(server, signupSessionToken)
  } catch (error) {
    if (error instanceof InvalidSignupSessionTokenError) {
      return { errorCode: "invalid_signup_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySignupPhoneNumberVerificationCode,
      `failed to validate signup session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (signupSession.phoneNumberVerified) {
    return { errorCode: "phone_number_already_verified" }
  }

  if (
    signupSession.phoneNumber === null ||
    signupSession.phoneNumberVerificationCodeHash === null ||
    signupSession.phoneNumberVerificationCodeSalt === null ||
    signupSession.phoneNumberVerificationCodeCreatedAt === null
  ) {
    return { errorCode: "phone_number_not_set" }
  }

  if (!(await server.phoneNumberVerificationRateLimit.consume(signupSession.phoneNumber))) {
    return { errorCode: "rate_limited" }
  }

  if (
    isPhoneCodeExpired(signupSession.phoneNumberVerificationCodeCreatedAt) ||
    !constantTimeCompare(
      signupSession.phoneNumberVerificationCodeHash,
      await hashPhoneCode(server, verificationCode, signupSession.phoneNumberVerificationCodeSalt)
    )
  ) {
    logSignupPhoneNumberVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      signupSession.id,
      signupSession.phoneNumber
    )

    return { errorCode: "incorrect_verification_code" }
  }

  try {
    await setSignupSessionAsPhoneNumberVerified(
      server,
      signupSession.id,
      signupSession.phoneNumberVerificationCodeHash
    )
  } catch (error) {
    // Another code may have been sent in the meantime.
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "incorrect_verification_code" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifySignupPhoneNumberVerificationCode,
      `failed to set signup session as phone number verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignupPhoneNumberVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    signupSession.id,
    signupSession.phoneNumber
  )

  return { values: {} }
}

export async function signInWithPhoneNumberAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (!verifyPhoneNumberPattern(phoneNumber)) {
    return { errorCode: "invalid_phone_number" }
  }

  let user

  try {
    user = await getUserByPhoneNumber(server, phoneNumber)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to get user by phone number: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return await signInUserAction(server, requestId, clientIPAddress, user, password)
}

// The part of sign_in that is the same for phone numbers and usernames.
export async function signInUserAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  user: User,
  password: string
): Promise<ActionResult<"sign_in">> {
  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logSigninPasswordVerificationFailedRequestEvent(server, requestId, clientIPAddress, user.id)
    return { errorCode: "incorrect_password" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, user.id)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, user.id)) {
    return { errorCode: "account_limit_reached" }
  }

  let rememberedDevice: RememberedDevice | null = null

  if (user.twoFactorMethod !== null) {
    rememberedDevice = await validateRequestRememberedDeviceToken(server, user.id)

    if (rememberedDevice === null) {
      return await startTwoFactorVerification(
        server,
        requestId,
        clientIPAddress,
        actionSignIn,
        user.id,
        null
      )
    }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await createAuthSession(
      server,
      user.id,
      rememberedDevice?.id
    ))
  } catch (error) {
    if (error instanceof PasskeyRequiredError) {
      return { errorCode: "passkey_required" }
    }

    // It was forgotten in the meantime.
    if (error instanceof ItemNotFoundError && rememberedDevice !== null) {
      return await startTwoFactorVerification(
        server,
        requestId,
        clientIPAddress,
        actionSignIn,
        user.id,
        null
      )
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignIn,
      `failed to create session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logSignedInRequestEvent(server, requestId, clientIPAddress, user.id, authSession.id)

  await notifySignedIn(server, requestId, clientIPAddress, actionSignIn, user)

  await callOnSignin(server, requestId, clientIPAddress, actionSignIn, user.id, authSession.id)

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function startPhoneCodeSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string
): Promise<ActionResult<"start_phone_code_signin">> {
  if (!verifyPhoneNumberPattern(phoneNumber)) {
    return { errorCode: "invalid_phone_number" }
  }

  let user

  try {
    user = await getUserByPhoneNumber(server, phoneNumber)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPhoneCodeSignin,
      `failed to get user by phone number: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.userPhoneCodeRateLimit,
      user.phoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let phoneCodeSigninSession
  let phoneCodeSigninSessionSecret: Uint8Array
  let phoneCode: string

  try {
    ;({ phoneCodeSigninSession, phoneCodeSigninSessionSecret, phoneCode } =
      await createPhoneCodeSigninSessionFromUserPhoneNumber(server, user.phoneNumber))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPhoneCodeSignin,
      `failed to create phone code signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneCodeSigninStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    phoneCodeSigninSession.id,
    phoneCodeSigninSession.userId,
    user.phoneNumber
  )

  try {
    await sendSigninPhoneCode(server, user.phoneNumber, phoneCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPhoneCodeSignin,
      `failed to send signin phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    user.phoneNumber,
    phoneMessageTypeSigninPhoneCode
  )

  const phoneCodeSigninSessionToken = createSessionToken(
    phoneCodeSigninSession.id,
    phoneCodeSigninSessionSecret
  )

  return { values: { phoneCodeSigninSessionToken } }
}

export async function cancelPhoneCodeSigninAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneCodeSigninSessionToken: string
): Promise<ActionResult<"cancel_phone_code_signin">> {
  let phoneCodeSigninSession

  try {
    phoneCodeSigninSession = await validatePhoneCodeSigninSessionToken(
      server,
      phoneCodeSigninSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneCodeSigninSessionTokenError) {
      return { errorCode: "invalid_phone_code_signin_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPhoneCodeSignin,
      `failed to validate phone code signin session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await deletePhoneCodeSigninSession(server, phoneCodeSigninSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPhoneCodeSignin,
      `failed to delete phone code signin session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyPhoneCodeSigninPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneCodeSigninSessionToken: string,
  phoneCode: string
): Promise<ActionResult<"verify_phone_code_signin_phone_code">> {
  let phoneCodeSigninSession

  try {
    phoneCodeSigninSession = await validatePhoneCodeSigninSessionToken(
      server,
      phoneCodeSigninSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneCodeSigninSessionTokenError) {
      return { errorCode: "invalid_phone_code_signin_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneCodeSigninPhoneCode,
      `failed to validate phone code signin session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let user

  try {
    user = await getUser(server, phoneCodeSigninSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneCodeSigninPhoneCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.phoneNumber === null) {
    return { errorCode: "conflict" }
  }

  if (
    !(await server.userPhoneCodeVerificationAuthenticationRateLimit.consume(
      phoneCodeSigninSession.userId
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  const phoneCodeHash = await hashPhoneCode(server, phoneCode, phoneCodeSigninSession.phoneCodeSalt)

  if (
    isPhoneCodeExpired(phoneCodeSigninSession.createdAt) ||
    !constantTimeCompare(phoneCodeSigninSession.phoneCodeHash, phoneCodeHash)
  ) {
    logPhoneCodeSigninPhoneCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      phoneCodeSigninSession.id,
      phoneCodeSigninSession.userId,
      user.phoneNumber
    )

    return { errorCode: "incorrect_phone_code" }
  }

  let signinAllowed: boolean

  try {
    signinAllowed = await isSigninAllowed(server, phoneCodeSigninSession.userId)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneCodeSigninPhoneCode,
      `failed to check if signin is allowed: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!signinAllowed) {
    return { errorCode: "signin_not_allowed" }
  }

  if (await isAccountLimitReached(server, user.id)) {
    return { errorCode: "account_limit_reached" }
  }

  let authSession
  let authSessionSecret: Uint8Array

  try {
    ;({ authSession, authSessionSecret } = await completePhoneCodeSigninSession(
      server,
      phoneCodeSigninSession.id,
      phoneCodeSigninSession.userId
    ))
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneCodeSigninPhoneCode,
      `failed to complete phone code signin: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneCodeSigninCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    phoneCodeSigninSession.id,
    phoneCodeSigninSession.userId,
    user.phoneNumber,
    authSession.id
  )

  await notifySignedIn(
    server,
    requestId,
    clientIPAddress,
    actionVerifyPhoneCodeSigninPhoneCode,
    user
  )

  await callOnSignin(
    server,
    requestId,
    clientIPAddress,
    actionVerifyPhoneCodeSigninPhoneCode,
    phoneCodeSigninSession.userId,
    authSession.id
  )

  return { values: { authSessionToken: createSessionToken(authSession.id, authSessionSecret) } }
}

export async function issueIdentityVerificationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<ActionResult<"issue_identity_verification_phone_code">> {
  let authSession: AuthSession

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
      actionIssueIdentityVerificationPhoneCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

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
      actionIssueIdentityVerificationPhoneCode,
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
      actionIssueIdentityVerificationPhoneCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "phone_code",
    identityVerificationSession.userPasswordVerified
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (user.phoneNumber === null) {
    return { errorCode: "phone_number_not_set" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.userPhoneMessageIntervalRateLimit,
      server.userPhoneMessageRateLimit,
      authSession.userId
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let phoneCode: string
  let userPhoneNumber: string

  try {
    ;({ phoneCode, userPhoneNumber } = await issueIdentityVerificationSessionPhoneCode(
      server,
      identityVerificationSession.id
    ))
  } catch (error) {
    if (error instanceof PhoneNumberNotSetError) {
      return { errorCode: "phone_number_not_set" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationPhoneCode,
      `failed to issue identity verification session phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationPhoneCodeIssuedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    identityVerificationSession.id,
    identityVerificationSession.verifyingAction,
    identityVerificationSession.verifyingActionId,
    userPhoneNumber
  )

  try {
    await sendIdentityVerificationPhoneCode(server, userPhoneNumber, phoneCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionIssueIdentityVerificationPhoneCode,
      `failed to send identity verification phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    userPhoneNumber,
    phoneMessageTypeIdentityVerificationPhoneCode
  )

  return { values: {} }
}

export async function revokeIdentityVerificationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string
): Promise<ActionResult<"revoke_identity_verification_phone_code">> {
  let authSession: AuthSession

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
      actionRevokeIdentityVerificationPhoneCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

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
      actionRevokeIdentityVerificationPhoneCode,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (identityVerificationSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (identityVerificationSession.phoneCodeHash === null) {
    return { errorCode: "phone_code_not_issued" }
  }

  try {
    await revokeIdentityVerificationSessionPhoneCode(server, identityVerificationSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionRevokeIdentityVerificationPhoneCode,
      `failed to revoke identity verification session phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyIdentityVerificationPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  identityVerificationSessionToken: string,
  phoneCode: string
): Promise<ActionResult<"verify_identity_verification_phone_code">> {
  let authSession: AuthSession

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
      actionVerifyIdentityVerificationPhoneCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let identityVerificationSession: IdentityVerificationSession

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
      actionVerifyIdentityVerificationPhoneCode,
      `failed to validate identity verification session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let userPhoneNumber: string

  try {
    userPhoneNumber = await getIdentityVerificationSessionUserPhoneNumber(
      server,
      identityVerificationSession.id
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPhoneCode,
      `failed to get identity verification session user phone number: ${String(error)}`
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
      actionVerifyIdentityVerificationPhoneCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSession.verifyingAction,
    "phone_code",
    identityVerificationSession.userPasswordVerified
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  const { phoneCodeHash, phoneCodeSalt, phoneCodeCreatedAt } = identityVerificationSession

  if (phoneCodeHash === null || phoneCodeSalt === null || phoneCodeCreatedAt === null) {
    return { errorCode: "phone_code_not_issued" }
  }

  const rateLimit =
    user.twoFactorMethod === null
      ? server.userPhoneCodeVerificationAuthenticationRateLimit
      : server.userTwoFactorCodeVerificationRateLimit

  if (!(await rateLimit.consume(authSession.userId))) {
    return { errorCode: "rate_limited" }
  }

  if (
    isPhoneCodeExpired(phoneCodeCreatedAt) ||
    !constantTimeCompare(phoneCodeHash, await hashPhoneCode(server, phoneCode, phoneCodeSalt))
  ) {
    logIdentityVerificationPhoneCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction,
      identityVerificationSession.verifyingActionId,
      userPhoneNumber
    )

    return { errorCode: "incorrect_phone_code" }
  }

  try {
    await completeIdentityVerification(
      server,
      identityVerificationSession.id,
      identityVerificationSession.verifyingAction
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyIdentityVerificationPhoneCode,
      `failed to complete identity verification: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logIdentityVerificationPhoneCodeVerificationCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    identityVerificationSession.id,
    identityVerificationSession.verifyingAction,
    identityVerificationSession.verifyingActionId,
    userPhoneNumber
  )

  if (user.twoFactorMethod !== null) {
    await rateLimit.reset?.(authSession.userId)
  }

  return { values: { verifiedAction: identityVerificationSession.verifyingAction } }
}

export async function startPhoneNumberUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string
): Promise<ActionResult<"start_phone_number_update">> {
  let authSession: AuthSession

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
      actionStartPhoneNumberUpdate,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession
  let phoneNumberUpdateSessionSecret: Uint8Array
  let identityVerificationSession
  let identityVerificationSessionSecret: Uint8Array

  try {
    ;({
      phoneNumberUpdateSession,
      phoneNumberUpdateSessionSecret,
      identityVerificationSession,
      identityVerificationSessionSecret
    } = await createPhoneNumberUpdateSession(server, authSession.id))
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPhoneNumberUpdate,
      `failed to create phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneNumberUpdateStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    phoneNumberUpdateSession.id,
    server.identityVerification ? identityVerificationSession.id : null
  )

  return {
    values: {
      phoneNumberUpdateSessionToken: createSessionToken(
        phoneNumberUpdateSession.id,
        phoneNumberUpdateSessionSecret
      ),
      ...(server.identityVerification && {
        identityVerificationSessionToken: createSessionToken(
          identityVerificationSession.id,
          identityVerificationSessionSecret
        )
      })
    }
  }
}

export async function cancelPhoneNumberUpdateAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string
): Promise<ActionResult<"cancel_phone_number_update">> {
  let authSession: AuthSession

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
      actionCancelPhoneNumberUpdate,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPhoneNumberUpdate,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!phoneNumberUpdateSession.identityVerified && server.identityVerification) {
    return { errorCode: "identity_not_verified" }
  }

  try {
    await deletePhoneNumberUpdateSession(server, phoneNumberUpdateSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionCancelPhoneNumberUpdate,
      `failed to delete phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function verifyPhoneNumberUpdateUserPasswordAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string,
  password: string
): Promise<ActionResult<"verify_phone_number_update_user_password">> {
  let authSession: AuthSession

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
      actionVerifyPhoneNumberUpdateUserPassword,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateUserPassword,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (phoneNumberUpdateSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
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
      actionVerifyPhoneNumberUpdateUserPassword,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  const methodErrorCode = getIdentityVerificationMethodErrorCode(
    user,
    identityVerificationSessionVerifyingActionPhoneNumberUpdate,
    "password"
  )

  if (methodErrorCode !== null) {
    return { errorCode: methodErrorCode }
  }

  if (!(await server.userPasswordAuthenticationRateLimit.consume(user.id))) {
    return { errorCode: "rate_limited" }
  }

  if (user.passwordHash === null || user.passwordSalt === null) {
    logPhoneNumberUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      phoneNumberUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  const passwordHash = await hashUserPassword(server, password, user.passwordSalt)

  if (!constantTimeCompare(user.passwordHash, passwordHash)) {
    logPhoneNumberUpdateUserPasswordVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      phoneNumberUpdateSession.id
    )

    return { errorCode: "incorrect_password" }
  }

  logPhoneNumberUpdateUserPasswordVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    phoneNumberUpdateSession.id
  )

  try {
    await setPhoneNumberUpdateAsUserIdentityVerified(server, phoneNumberUpdateSession.id)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateUserPassword,
      `failed to set phone number update session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function setPhoneNumberUpdateNewPhoneNumberAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string,
  newPhoneNumber: string | null
): Promise<ActionResult<"set_phone_number_update_new_phone_number">> {
  let authSession: AuthSession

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
      actionSetPhoneNumberUpdateNewPhoneNumber,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPhoneNumberUpdateNewPhoneNumber,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (phoneNumberUpdateSession.newPhoneNumber !== null) {
    return { errorCode: "new_phone_number_already_set" }
  }

  if (newPhoneNumber === null) {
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
        actionSetPhoneNumberUpdateNewPhoneNumber,
        `failed to get user: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (user.phoneNumber === null) {
      return { errorCode: "phone_number_not_set" }
    }

    if (user.twoFactorMethod === "phone_code") {
      return { errorCode: "used_for_two_factor" }
    }

    let phoneNumber: string

    try {
      phoneNumber = await completePhoneNumberRemoval(
        server,
        phoneNumberUpdateSession.id,
        authSession.userId
      )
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
        actionSetPhoneNumberUpdateNewPhoneNumber,
        `failed to complete phone number removal: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    logPhoneNumberRemovalCompletedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      phoneNumberUpdateSession.id,
      phoneNumber
    )

    return { values: { phoneNumberUpdateSessionToken: "" } }
  }

  if (!verifyPhoneNumberPattern(newPhoneNumber)) {
    return { errorCode: "invalid_phone_number" }
  }

  let newPhoneNumberAvailable: boolean

  try {
    newPhoneNumberAvailable = await checkUserPhoneNumberAvailability(server, newPhoneNumber)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPhoneNumberUpdateNewPhoneNumber,
      `failed to check user phone number availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!newPhoneNumberAvailable) {
    return { errorCode: "phone_number_already_used" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.unverifiedPhoneNumberMessageRateLimit,
      newPhoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let newPhoneNumberVerificationCode: string

  try {
    newPhoneNumberVerificationCode = await setPhoneNumberUpdateSessionNewPhoneNumber(
      server,
      phoneNumberUpdateSession.id,
      newPhoneNumber
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPhoneNumberUpdateNewPhoneNumber,
      `failed to set phone number update session new phone number: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
      server,
      newPhoneNumber,
      newPhoneNumberVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSetPhoneNumberUpdateNewPhoneNumber,
      `failed to send phone number update new phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    newPhoneNumber,
    phoneMessageTypePhoneNumberUpdateNewPhoneNumberVerificationCode
  )

  return { values: {} }
}

export async function sendPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string
): Promise<ActionResult<"send_phone_number_update_new_phone_number_verification_code">> {
  let authSession: AuthSession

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
      actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (phoneNumberUpdateSession.newPhoneNumber === null) {
    return { errorCode: "new_phone_number_not_set" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.unverifiedPhoneNumberMessageRateLimit,
      phoneNumberUpdateSession.newPhoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let newPhoneNumberVerificationCode: string

  try {
    newPhoneNumberVerificationCode =
      await replacePhoneNumberUpdateSessionNewPhoneNumberVerificationCode(
        server,
        phoneNumberUpdateSession.id
      )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to replace new phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
      server,
      phoneNumberUpdateSession.newPhoneNumber,
      newPhoneNumberVerificationCode
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSendPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to send phone number update new phone number verification code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    phoneNumberUpdateSession.newPhoneNumber,
    phoneMessageTypePhoneNumberUpdateNewPhoneNumberVerificationCode
  )

  return { values: {} }
}

export async function verifyPhoneNumberUpdateNewPhoneNumberVerificationCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string,
  verificationCode: string
): Promise<ActionResult<"verify_phone_number_update_new_phone_number_verification_code">> {
  let authSession: AuthSession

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
      actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to validate auth session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let phoneNumberUpdateSession: PhoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  if (phoneNumberUpdateSession.newPhoneNumber === null) {
    return { errorCode: "new_phone_number_not_set" }
  }

  if (
    phoneNumberUpdateSession.newPhoneNumberVerificationCodeHash === null ||
    phoneNumberUpdateSession.newPhoneNumberVerificationCodeSalt === null ||
    phoneNumberUpdateSession.newPhoneNumberVerificationCodeCreatedAt === null
  ) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
      "new phone number verification code not defined"
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.phoneNumberVerificationRateLimit.consume(
      phoneNumberUpdateSession.newPhoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  if (
    isPhoneCodeExpired(phoneNumberUpdateSession.newPhoneNumberVerificationCodeCreatedAt) ||
    !constantTimeCompare(
      phoneNumberUpdateSession.newPhoneNumberVerificationCodeHash,
      await hashPhoneCode(
        server,
        verificationCode,
        phoneNumberUpdateSession.newPhoneNumberVerificationCodeSalt
      )
    )
  ) {
    logPhoneNumberUpdateNewPhoneNumberVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      authSession.id,
      authSession.userId,
      phoneNumberUpdateSession.id,
      phoneNumberUpdateSession.newPhoneNumber
    )

    return { errorCode: "incorrect_verification_code" }
  }

  let newPhoneNumberAvailable: boolean

  try {
    newPhoneNumberAvailable = await checkUserPhoneNumberAvailability(
      server,
      phoneNumberUpdateSession.newPhoneNumber
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to check user phone number availability: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (!newPhoneNumberAvailable) {
    return { errorCode: "phone_number_already_used" }
  }

  try {
    await completePhoneNumberUpdate(
      server,
      phoneNumberUpdateSession.id,
      phoneNumberUpdateSession.newPhoneNumberVerificationCodeHash
    )
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof ItemConflictError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPhoneNumberUpdateNewPhoneNumberVerificationCode,
      `failed to complete phone number update: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneNumberUpdateCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    phoneNumberUpdateSession.id,
    phoneNumberUpdateSession.newPhoneNumber
  )

  return { values: {} }
}

export async function startPhoneNumberPasswordResetAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  phoneNumber: string,
  startedWithUsername = false
): Promise<ActionResult<"start_password_reset">> {
  if (!verifyPhoneNumberPattern(phoneNumber)) {
    return { errorCode: "invalid_phone_number" }
  }

  let user

  try {
    user = await getUserByPhoneNumber(server, phoneNumber)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "user_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to get user by phone number: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.passkeyOnly) {
    return { errorCode: "passkey_required" }
  }

  if (
    !(await consumePhoneMessageRateLimit(
      server,
      clientIPAddress,
      server.phoneMessageIntervalRateLimit,
      server.userPhoneCodeRateLimit,
      user.phoneNumber
    ))
  ) {
    return { errorCode: "rate_limited" }
  }

  let passwordResetSession
  let passwordResetSessionSecret: Uint8Array
  let phoneCode: string

  try {
    ;({ passwordResetSession, passwordResetSessionSecret, phoneCode } =
      await createPasswordResetFromUserPhoneNumber(server, user.phoneNumber, startedWithUsername))
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to create password reset: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneNumberPasswordResetStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passwordResetSession.id,
    passwordResetSession.userId,
    user.phoneNumber
  )

  try {
    await sendPasswordResetPhoneCode(server, user.phoneNumber, phoneCode)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionStartPasswordReset,
      `failed to send password reset phone code: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logRequestPhoneMessage(
    server,
    requestId,
    clientIPAddress,
    user.phoneNumber,
    phoneMessageTypePasswordResetPhoneCode
  )

  const passwordResetSessionToken = createSessionToken(
    passwordResetSession.id,
    passwordResetSessionSecret
  )

  return { values: { passwordResetSessionToken } }
}

export async function verifyPasswordResetPhoneCodeAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  passwordResetSessionToken: string,
  phoneCode: string
): Promise<ActionResult<"verify_password_reset_phone_code">> {
  let passwordResetSession

  try {
    passwordResetSession = await validatePasswordResetToken(server, passwordResetSessionToken)
  } catch (error) {
    if (error instanceof InvalidPasswordResetTokenError) {
      return { errorCode: "invalid_password_reset_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetPhoneCode,
      `failed to validate password reset session token: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordResetSession.identityVerified) {
    return { errorCode: "user_identity_already_verified" }
  }

  if (passwordResetSession.phoneCodeHash === null || passwordResetSession.phoneCodeSalt === null) {
    return { errorCode: "phone_code_not_issued" }
  }

  let userPhoneNumber: string

  try {
    userPhoneNumber = await getPasswordResetUserPhoneNumber(server, passwordResetSession.id)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetPhoneCode,
      `failed to get password reset session user phone number: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (
    !(await server.userPasswordResetCodeVerificationRateLimit.consume(passwordResetSession.userId))
  ) {
    return { errorCode: "rate_limited" }
  }

  const phoneCodeHash = await hashPhoneCode(server, phoneCode, passwordResetSession.phoneCodeSalt)

  if (
    isPhoneCodeExpired(passwordResetSession.createdAt) ||
    !constantTimeCompare(passwordResetSession.phoneCodeHash, phoneCodeHash)
  ) {
    logPasswordResetPhoneCodeVerificationFailedRequestEvent(
      server,
      requestId,
      clientIPAddress,
      passwordResetSession.id,
      passwordResetSession.userId,
      userPhoneNumber
    )

    return { errorCode: "incorrect_phone_code" }
  }

  logPasswordResetPhoneCodeVerifiedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    passwordResetSession.id,
    passwordResetSession.userId,
    userPhoneNumber
  )

  try {
    await setPasswordResetSessionAsUserIdentityVerified(
      server,
      passwordResetSession.id,
      "phone_code"
    )
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetPhoneCode,
      `failed to set password reset session as user identity verified: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  let user

  try {
    user = await getUser(server, passwordResetSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetPhoneCode,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (user.twoFactorMethod !== null && user.twoFactorMethod !== "phone_code") {
    return await startTwoFactorVerification(
      server,
      requestId,
      clientIPAddress,
      actionVerifyPasswordResetPhoneCode,
      user.id,
      passwordResetSession.id
    )
  }

  return { values: {} }
}
