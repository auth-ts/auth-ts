import { encodeBase64 } from "@oslojs/encoding"
import {
  InvalidAccountDeletionSessionTokenError,
  validateRequestAccountDeletionSessionToken
} from "./account_deletion"
import {
  type AuthSession,
  createAuthSessionTokenCookie,
  InvalidAuthSessionTokenError,
  validateRequestAuthSessionToken
} from "./auth_session"
import {
  InvalidEmailAddressUpdateSessionTokenError,
  validateRequestEmailAddressUpdateSessionToken
} from "./email_address_update"
import {
  getEmailCodeSigninSessionUserEmailAddress,
  InvalidEmailCodeSigninSessionTokenError,
  validateRequestEmailCodeSigninSessionToken
} from "./email_code_signin"
import { ItemNotFoundError } from "./errors"
import {
  InvalidIdentityVerificationSessionTokenError,
  validateRequestIdentityVerificationSessionToken
} from "./identity_verification"
import { getPasskey, getUserPasskeys } from "./passkey"
import {
  InvalidPasskeyDeletionSessionTokenError,
  validateRequestPasskeyDeletionSessionToken
} from "./passkey_deletion"
import {
  InvalidPasskeyRegistrationSessionTokenError,
  validateRequestPasskeyRegistrationSessionToken
} from "./passkey_registration"
import {
  getPasswordResetUserEmailAddress,
  InvalidPasswordResetTokenError,
  validateRequestPasswordResetToken
} from "./password_reset"
import {
  InvalidPasswordUpdateSessionTokenError,
  validateRequestPasswordUpdateSessionToken
} from "./password_update"
import { getWebauthnAuthenticatorName, type Server } from "./server"
import { InvalidSignupSessionTokenError, validateRequestSignupSessionToken } from "./signup"
import { getUser } from "./user"

export interface AuthSessionState {
  authSessionToken: string
  authSessionTokenCookie: string
  user: { id: string; emailAddress: string; passwordSet: boolean }
}

export interface PasskeyState {
  id: string
  name: string
}

export interface SignupSessionState {
  signupSessionToken: string
  targetUserId: string
  emailAddress: string
  emailAddressVerified: boolean
  passkeyWebauthnCredentialSet: boolean
  passkeyAuthenticatorName: string | null
}

export interface EmailCodeSigninSessionState {
  emailCodeSigninSessionToken: string
  userEmailAddress: string
}

export interface IdentityVerificationSessionState {
  identityVerificationSessionToken: string
  verifyingAction: string
  passkeyVerificationChallenge: string
  emailCodeIssued: boolean
}

export interface EmailAddressUpdateSessionState {
  emailAddressUpdateSessionToken: string
  identityVerified: boolean
  newEmailAddress: string | null
}

export interface PasskeyRegistrationSessionState {
  passkeyRegistrationSessionToken: string
  identityVerified: boolean
  passkeyWebauthnCredentialSet: boolean
  passkeyAuthenticatorName: string | null
}

export interface PasskeyDeletionSessionState {
  passkeyDeletionSessionToken: string
  identityVerified: boolean
  passkey: PasskeyState
}

export interface AccountDeletionSessionState {
  accountDeletionSessionToken: string
  identityVerified: boolean
}

export interface PasswordUpdateSessionState {
  passwordUpdateSessionToken: string
  userIdentityVerified: boolean
}

export interface PasswordResetSessionState {
  passwordResetSessionToken: string
  userIdentityVerified: boolean
  userEmailAddress: string
}

async function nullOnError<T>(
  promise: Promise<T>,
  expectedError: new () => Error
): Promise<T | null> {
  try {
    return await promise
  } catch (error) {
    if (error instanceof expectedError) {
      return null
    }
    throw error
  }
}

function getRequestAuthSession(
  server: Server,
  request: Request
): Promise<[AuthSession, string] | null> {
  return nullOnError(validateRequestAuthSessionToken(server, request), InvalidAuthSessionTokenError)
}

async function getOwnedSession<T extends { authSessionId: string }>(
  server: Server,
  request: Request,
  validate: (server: Server, request: Request) => Promise<[T, string]>,
  invalidTokenError: new () => Error
): Promise<[T, string] | null> {
  const authSession = await getRequestAuthSession(server, request)
  if (authSession === null) {
    return null
  }
  const session = await nullOnError(validate(server, request), invalidTokenError)
  if (session === null || session[0].authSessionId !== authSession[0].id) {
    return null
  }
  return session
}

function getAuthenticatorName(server: Server, authenticatorId: Uint8Array | null): string | null {
  return authenticatorId === null ? null : getWebauthnAuthenticatorName(server, authenticatorId)
}

export async function getAuthSessionState(
  server: Server,
  request: Request
): Promise<AuthSessionState | null> {
  const result = await getRequestAuthSession(server, request)
  if (result === null) {
    return null
  }
  const [authSession, authSessionToken] = result
  const user = await nullOnError(getUser(server, authSession.userId), ItemNotFoundError)
  if (user === null) {
    return null
  }
  return {
    authSessionToken,
    authSessionTokenCookie: createAuthSessionTokenCookie(server, authSessionToken),
    user: {
      id: user.id,
      emailAddress: user.emailAddress,
      passwordSet: user.passwordHash !== null
    }
  }
}

export async function getPasskeysState(server: Server, request: Request): Promise<PasskeyState[]> {
  const result = await getRequestAuthSession(server, request)
  if (result === null) {
    return []
  }
  const passkeys = await getUserPasskeys(server, result[0].userId)
  return passkeys.map(({ id, name }) => ({ id, name }))
}

export async function getSignupSessionState(
  server: Server,
  request: Request
): Promise<SignupSessionState | null> {
  const result = await nullOnError(
    validateRequestSignupSessionToken(server, request),
    InvalidSignupSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, signupSessionToken] = result
  return {
    signupSessionToken,
    targetUserId: session.targetUserId,
    emailAddress: session.emailAddress,
    emailAddressVerified: session.emailAddressVerified,
    passkeyWebauthnCredentialSet: session.passkeyWebauthnCredentialId !== null,
    passkeyAuthenticatorName: getAuthenticatorName(server, session.passkeyWebauthnAuthenticatorId)
  }
}

export async function getEmailCodeSigninSessionState(
  server: Server,
  request: Request
): Promise<EmailCodeSigninSessionState | null> {
  const result = await nullOnError(
    validateRequestEmailCodeSigninSessionToken(server, request),
    InvalidEmailCodeSigninSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, emailCodeSigninSessionToken] = result
  const userEmailAddress = await nullOnError(
    getEmailCodeSigninSessionUserEmailAddress(server, session.id),
    ItemNotFoundError
  )
  if (userEmailAddress === null) {
    return null
  }
  return { emailCodeSigninSessionToken, userEmailAddress }
}

export async function getIdentityVerificationSessionState(
  server: Server,
  request: Request
): Promise<IdentityVerificationSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestIdentityVerificationSessionToken,
    InvalidIdentityVerificationSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, identityVerificationSessionToken] = result
  return {
    identityVerificationSessionToken,
    verifyingAction: session.verifyingAction,
    passkeyVerificationChallenge: encodeBase64(session.passkeyVerificationChallenge),
    emailCodeIssued: session.emailCodeHash !== null
  }
}

export async function getEmailAddressUpdateSessionState(
  server: Server,
  request: Request
): Promise<EmailAddressUpdateSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestEmailAddressUpdateSessionToken,
    InvalidEmailAddressUpdateSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, emailAddressUpdateSessionToken] = result
  return {
    emailAddressUpdateSessionToken,
    identityVerified: session.identityVerified,
    newEmailAddress: session.newEmailAddress
  }
}

export async function getPasskeyRegistrationSessionState(
  server: Server,
  request: Request
): Promise<PasskeyRegistrationSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestPasskeyRegistrationSessionToken,
    InvalidPasskeyRegistrationSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, passkeyRegistrationSessionToken] = result
  return {
    passkeyRegistrationSessionToken,
    identityVerified: session.identityVerified,
    passkeyWebauthnCredentialSet: session.passkeyWebauthnCredentialId !== null,
    passkeyAuthenticatorName: getAuthenticatorName(server, session.passkeyWebauthnAuthenticatorId)
  }
}

export async function getPasskeyDeletionSessionState(
  server: Server,
  request: Request
): Promise<PasskeyDeletionSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestPasskeyDeletionSessionToken,
    InvalidPasskeyDeletionSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, passkeyDeletionSessionToken] = result
  const passkey = await nullOnError(getPasskey(server, session.passkeyId), ItemNotFoundError)
  if (passkey === null) {
    return null
  }
  return {
    passkeyDeletionSessionToken,
    identityVerified: session.identityVerified,
    passkey: { id: passkey.id, name: passkey.name }
  }
}

export async function getAccountDeletionSessionState(
  server: Server,
  request: Request
): Promise<AccountDeletionSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestAccountDeletionSessionToken,
    InvalidAccountDeletionSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, accountDeletionSessionToken] = result
  return { accountDeletionSessionToken, identityVerified: session.identityVerified }
}

export async function getPasswordUpdateSessionState(
  server: Server,
  request: Request
): Promise<PasswordUpdateSessionState | null> {
  const result = await getOwnedSession(
    server,
    request,
    validateRequestPasswordUpdateSessionToken,
    InvalidPasswordUpdateSessionTokenError
  )
  if (result === null) {
    return null
  }
  const [session, passwordUpdateSessionToken] = result
  return { passwordUpdateSessionToken, userIdentityVerified: session.userIdentityVerified }
}

export async function getPasswordResetSessionState(
  server: Server,
  request: Request
): Promise<PasswordResetSessionState | null> {
  const result = await nullOnError(
    validateRequestPasswordResetToken(server, request),
    InvalidPasswordResetTokenError
  )
  if (result === null) {
    return null
  }
  const [session, passwordResetSessionToken] = result
  const userEmailAddress = await nullOnError(
    getPasswordResetUserEmailAddress(server, session.id),
    ItemNotFoundError
  )
  if (userEmailAddress === null) {
    return null
  }
  return {
    passwordResetSessionToken,
    userIdentityVerified: session.userIdentityVerified,
    userEmailAddress
  }
}
