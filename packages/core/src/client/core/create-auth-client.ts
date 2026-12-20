import type { AuthUser } from "../../core/auth-database"
import type { ProviderTokenResult } from "../../endpoints/identities/$id/token"
import type { PasswordRequiredResult } from "../../endpoints/sign-in/code"
import type {
  Passkey,
  PasskeyNameSuggestion,
  WebauthnCredentialIdsResult
} from "../../endpoints/user/passkeys"
import type { IdentityVerificationResult } from "../../endpoints/user/verify"
import { decodeToken } from "../lib/decode-token"
import type {
  DeleteIdentityInput,
  DeletePasskeyInput,
  RevokeSessionInput,
  SetNewEmailInput,
  SetNewPhoneNumberInput,
  SetNewUsernameInput,
  SetPasskeyNameInput,
  SetPasskeyWebauthnCredentialInput,
  SignOutInput,
  StartPasskeyDeletionInput,
  UpdateUserInput,
  VerifyCodeInput,
  VerifyIdentityWithPasswordInput
} from "../methods/account"
import {
  cancelEmailUpdate,
  cancelIdentityDeletion,
  cancelIdentityVerification,
  cancelPasskeyDeletion,
  cancelPasskeyRegistration,
  cancelPasswordUpdate,
  cancelPhoneUpdate,
  cancelProviderConnection,
  cancelSessionRevocation,
  cancelUserDeletion,
  cancelUsernameUpdate,
  deleteIdentity,
  deletePasskey,
  deleteUser,
  getWebauthnCredentialIds,
  listPasskeys,
  revokeIdentityCode,
  revokeSession,
  sendEmailUpdateCode,
  sendIdentityCode,
  sendPhoneUpdateCode,
  setNewEmail,
  setNewPhoneNumber,
  setNewUsername,
  setPasskeyName,
  setPasskeyWebauthnCredential,
  setPasswordUpdateNewPassword,
  signOut,
  startEmailUpdate,
  startIdentityDeletion,
  startPasskeyDeletion,
  startPasskeyRegistration,
  startPasswordUpdate,
  startPhoneUpdate,
  startProviderConnection,
  startSessionRevocation,
  startUserDeletion,
  startUsernameUpdate,
  updateUser,
  verifyEmailUpdate,
  verifyIdentity,
  verifyIdentityWithPasskey,
  verifyIdentityWithPassword,
  verifyPhoneUpdate
} from "../methods/account"
import type { GetTokenOptions, RefreshToken } from "../methods/get-token"
import { createGetToken } from "../methods/get-token"
import type {
  GetProviderTokenInput,
  SwitchUserInput
} from "../methods/identities-and-users"
import {
  getProviderToken,
  listUsers,
  switchUser
} from "../methods/identities-and-users"
import type { OAuthNavigationInput } from "../methods/oauth"
import {
  connectProvider,
  signInWithProvider,
  verifyIdentityWithProvider
} from "../methods/oauth"
import type {
  PasskeyPromptInput,
  SendSignInCodeInput,
  SetNewPasswordInput,
  SetSignupPasswordInput,
  SignInAsGuestInput,
  SignInResult,
  SignInWithCodeInput,
  SignInWithPasskeyInput,
  SignInWithPasswordInput,
  StartPasswordResetInput,
  VerifyPasswordResetInput
} from "../methods/sign-in"
import {
  cancelPasskeySignIn,
  cancelPasswordReset,
  cancelSignIn,
  sendSignInCode,
  setPasswordResetNewPassword,
  setSignupPassword,
  signInAsGuest,
  signInWithCode,
  signInWithPasskey,
  signInWithPassword,
  startPasskeySignIn,
  startPasswordReset,
  verifyPasswordReset
} from "../methods/sign-in"
import { createAuthClientInternals } from "./auth-client-internals"
import type { AuthClientOptions } from "./auth-client-options"

/** The client `createAuthClient` returns. */
export interface AuthClient<Password extends boolean = false> {
  /** A valid access token, refreshed when needed, or `null` when signed out. */
  getToken: (options?: GetTokenOptions) => Promise<string | null>
  /** Fetches a new token and its user now, or `null` when signed out. */
  refresh: RefreshToken["refresh"]
  /** Starts a sign-in and sends its code. */
  sendSignInCode: (input: SendSignInCodeInput) => Promise<void>
  /** Cancels the sign-in `sendSignInCode` started. */
  cancelSignIn: () => Promise<void>
  /** Verifies a code and signs in, creating the account if new. */
  signInWithCode: (
    input: SignInWithCodeInput
  ) => Promise<
    Password extends true ? SignInResult | PasswordRequiredResult : SignInResult
  >
  /** Signs in with an address and password. */
  signInWithPassword: (input: SignInWithPasswordInput) => Promise<SignInResult>
  /** Sets the sign-up's password, creating the account. */
  setSignupPassword: (input: SetSignupPasswordInput) => Promise<SignInResult>
  /** Starts a password reset, emailing a code. */
  startPasswordReset: (input: StartPasswordResetInput) => Promise<void>
  /** Cancels the password reset. */
  cancelPasswordReset: () => Promise<void>
  /** Verifies the reset's emailed code. */
  verifyPasswordReset: (input: VerifyPasswordResetInput) => Promise<void>
  /** Sets the new password and signs in. */
  setPasswordResetNewPassword: (
    input: SetNewPasswordInput
  ) => Promise<SignInResult>
  /** Signs in as a guest. Needs `guest: true` on the server. */
  signInAsGuest: (input?: SignInAsGuestInput) => Promise<SignInResult>
  /** Fetches the passkey challenge early. Optional. */
  startPasskeySignIn: () => Promise<void>
  /** Cancels the passkey sign-in and its prompt. */
  cancelPasskeySignIn: () => Promise<void>
  /** Signs in with a passkey. */
  signInWithPasskey: (input?: SignInWithPasskeyInput) => Promise<SignInResult>
  /** Sends the browser to a provider to sign in. Never links accounts. */
  signInWithProvider: (input: OAuthNavigationInput) => Promise<void>
  /** Starts connecting a provider. Guests sign in with it instead. */
  startProviderConnection: () => Promise<void>
  /** Cancels a connection whose identity is verified. */
  cancelProviderConnection: () => Promise<void>
  /** Sends the browser to a provider to link it, once verified. */
  connectProvider: (input: OAuthNavigationInput) => Promise<void>
  /** Starts disconnecting a provider. */
  startIdentityDeletion: () => Promise<void>
  /** Cancels a disconnection whose identity is verified. */
  cancelIdentityDeletion: () => Promise<void>
  /** Disconnects a provider, once verified. */
  deleteIdentity: (input: DeleteIdentityInput) => Promise<void>
  /**
   * A live access token for one connected account's API.
   * @throws {AuthError} `provider_reconnect_required` when the grant is gone.
   */
  getProviderToken: (
    input: GetProviderTokenInput
  ) => Promise<ProviderTokenResult>
  /** Every user signed in to this browser. Needs `multiUser`. */
  listUsers: () => Promise<AuthUser[]>
  /** Switches to another user signed in to this browser. Needs `multiUser`. */
  switchUser: (input: SwitchUserInput) => Promise<AuthUser>
  /** Updates `name`, `image` or additional fields, and returns the user. */
  updateUser: (input: UpdateUserInput) => Promise<AuthUser>
  /** Starts deleting the account. */
  startUserDeletion: () => Promise<void>
  /** Cancels a deletion whose identity is verified. */
  cancelUserDeletion: () => Promise<void>
  /** Deletes the account, once identity is verified. */
  deleteUser: () => Promise<void>
  /** Starts revoking one session. */
  startSessionRevocation: () => Promise<void>
  /** Cancels a revocation whose identity is verified. */
  cancelSessionRevocation: () => Promise<void>
  /** Signs out another device, once verified. */
  revokeSession: (input: RevokeSessionInput) => Promise<void>
  /** Sends the identity code. */
  sendIdentityCode: () => Promise<void>
  /** Stops the last identity code from working. */
  revokeIdentityCode: () => Promise<void>
  /** Verifies the code for the started action. */
  verifyIdentity: (
    input: VerifyCodeInput
  ) => Promise<IdentityVerificationResult>
  /** Verifies the started action with a passkey. */
  verifyIdentityWithPasskey: (
    input?: PasskeyPromptInput
  ) => Promise<IdentityVerificationResult>
  /** Verifies the action with the current password. */
  verifyIdentityWithPassword: (
    input: VerifyIdentityWithPasswordInput
  ) => Promise<IdentityVerificationResult>
  /**
   * Sends the browser to a linked provider to verify the started action.
   * Returns to `redirect` verified, or to `errorRedirect` with `?error=`.
   */
  verifyIdentityWithProvider: (input: OAuthNavigationInput) => Promise<void>
  /** Cancels the identity check and its action. */
  cancelIdentityVerification: () => Promise<IdentityVerificationResult>
  /** The user's passkeys, oldest first. */
  listPasskeys: () => Promise<Passkey[]>
  /** The credential ids of the user's passkeys, oldest first. */
  getWebauthnCredentialIds: () => Promise<WebauthnCredentialIdsResult>
  /** Starts registering a passkey. */
  startPasskeyRegistration: () => Promise<void>
  /** Cancels a registration whose identity is verified. */
  cancelPasskeyRegistration: () => Promise<void>
  /** Creates the passkey, once verified. */
  setPasskeyWebauthnCredential: (
    input: SetPasskeyWebauthnCredentialInput
  ) => Promise<PasskeyNameSuggestion>
  /** Names the passkey, completing the registration. */
  setPasskeyName: (input: SetPasskeyNameInput) => Promise<Passkey>
  /** Starts deleting a passkey. */
  startPasskeyDeletion: (input: StartPasskeyDeletionInput) => Promise<void>
  /** Cancels a verified passkey deletion. */
  cancelPasskeyDeletion: () => Promise<void>
  /** Deletes the passkey, once verified. */
  deletePasskey: (input: DeletePasskeyInput) => Promise<void>
  /** Starts changing the password. Needs `password`. */
  startPasswordUpdate: () => Promise<void>
  /** Cancels a verified password update. */
  cancelPasswordUpdate: () => Promise<void>
  /** Sets the new password, once verified. */
  setPasswordUpdateNewPassword: (input: SetNewPasswordInput) => Promise<void>
  /** Starts changing the username. Needs `password`. */
  startUsernameUpdate: () => Promise<void>
  /** Cancels a verified username update. */
  cancelUsernameUpdate: () => Promise<void>
  /** Sets or removes the username, once verified. */
  setNewUsername: (input: SetNewUsernameInput) => Promise<AuthUser>
  /** Starts changing the email address. */
  startEmailUpdate: () => Promise<void>
  /** Cancels a verified email update. */
  cancelEmailUpdate: () => Promise<void>
  /** Sets the new email address, once. */
  setNewEmail: (input: SetNewEmailInput) => Promise<void>
  /** Sends the new email address another code. */
  sendEmailUpdateCode: () => Promise<void>
  /** Verifies that code and changes the account's email. */
  verifyEmailUpdate: (input: VerifyCodeInput) => Promise<AuthUser>
  /** Starts changing the phone number. */
  startPhoneUpdate: () => Promise<void>
  /** Cancels a verified phone update. */
  cancelPhoneUpdate: () => Promise<void>
  /** Sets the new phone number, once. */
  setNewPhoneNumber: (input: SetNewPhoneNumberInput) => Promise<void>
  /** Sends the new phone number another code. */
  sendPhoneUpdateCode: () => Promise<void>
  /** Verifies that code and changes the account's phone number. */
  verifyPhoneUpdate: (input: VerifyCodeInput) => Promise<AuthUser>
  /** Signs out this browser, one user or all, locally or everywhere. */
  signOut: (input?: SignOutInput) => Promise<void>
  /** Sets the locale sent as `Accept-Language`. */
  setLocale: (locale: string | undefined) => void
  /** Drops the in-memory token, for retrying a 401. The session stays. */
  clearToken: () => void
  /** Reads a token's claims without verifying it. Never authorize with it. */
  decodeToken: typeof decodeToken
}

/**
 * Creates the auth client.
 *
 * Construction makes no request and touches no storage, so it is safe during
 * server-side rendering. The first authenticated call refreshes the token.
 */
export function createAuthClient<Password extends boolean = false>(
  options?: AuthClientOptions & { password?: Password }
): AuthClient<Password>
/** A conditional return type needs this overload. */
export function createAuthClient(
  options: AuthClientOptions = {}
): AuthClient<boolean> {
  const internals = createAuthClientInternals(options)

  const { getToken, requireToken, refresh } = createGetToken(internals)
  internals.requireToken = requireToken

  return {
    getToken,
    refresh,
    sendSignInCode: (input) => sendSignInCode(internals, input),
    cancelSignIn: () => cancelSignIn(internals),
    signInWithCode: (input) => signInWithCode(internals, input),
    signInWithPassword: (input) => signInWithPassword(internals, input),
    setSignupPassword: (input) => setSignupPassword(internals, input),
    startPasswordReset: (input) => startPasswordReset(internals, input),
    cancelPasswordReset: () => cancelPasswordReset(internals),
    verifyPasswordReset: (input) => verifyPasswordReset(internals, input),
    setPasswordResetNewPassword: (input) =>
      setPasswordResetNewPassword(internals, input),
    signInAsGuest: (input) => signInAsGuest(internals, input),
    startPasskeySignIn: () => startPasskeySignIn(internals),
    cancelPasskeySignIn: () => cancelPasskeySignIn(internals),
    signInWithPasskey: (input) => signInWithPasskey(internals, input),
    signInWithProvider: (input) => signInWithProvider(internals, input),
    startProviderConnection: () => startProviderConnection(internals),
    cancelProviderConnection: () => cancelProviderConnection(internals),
    connectProvider: (input) => connectProvider(internals, input),
    startIdentityDeletion: () => startIdentityDeletion(internals),
    cancelIdentityDeletion: () => cancelIdentityDeletion(internals),
    deleteIdentity: (input) => deleteIdentity(internals, input),
    getProviderToken: (input) => getProviderToken(internals, input),
    listUsers: () => listUsers(internals),
    switchUser: (input) => switchUser(internals, input),
    updateUser: (input) => updateUser(internals, input),
    startUserDeletion: () => startUserDeletion(internals),
    cancelUserDeletion: () => cancelUserDeletion(internals),
    deleteUser: () => deleteUser(internals),
    startSessionRevocation: () => startSessionRevocation(internals),
    cancelSessionRevocation: () => cancelSessionRevocation(internals),
    revokeSession: (input) => revokeSession(internals, input),
    sendIdentityCode: () => sendIdentityCode(internals),
    revokeIdentityCode: () => revokeIdentityCode(internals),
    verifyIdentity: (input) => verifyIdentity(internals, input),
    verifyIdentityWithPasskey: (input) =>
      verifyIdentityWithPasskey(internals, input),
    verifyIdentityWithPassword: (input) =>
      verifyIdentityWithPassword(internals, input),
    verifyIdentityWithProvider: (input) =>
      verifyIdentityWithProvider(internals, input),
    cancelIdentityVerification: () => cancelIdentityVerification(internals),
    listPasskeys: () => listPasskeys(internals),
    getWebauthnCredentialIds: () => getWebauthnCredentialIds(internals),
    startPasskeyRegistration: () => startPasskeyRegistration(internals),
    cancelPasskeyRegistration: () => cancelPasskeyRegistration(internals),
    setPasskeyWebauthnCredential: (input) =>
      setPasskeyWebauthnCredential(internals, input),
    setPasskeyName: (input) => setPasskeyName(internals, input),
    startPasskeyDeletion: (input) => startPasskeyDeletion(internals, input),
    cancelPasskeyDeletion: () => cancelPasskeyDeletion(internals),
    deletePasskey: (input) => deletePasskey(internals, input),
    startPasswordUpdate: () => startPasswordUpdate(internals),
    cancelPasswordUpdate: () => cancelPasswordUpdate(internals),
    setPasswordUpdateNewPassword: (input) =>
      setPasswordUpdateNewPassword(internals, input),
    startUsernameUpdate: () => startUsernameUpdate(internals),
    cancelUsernameUpdate: () => cancelUsernameUpdate(internals),
    setNewUsername: (input) => setNewUsername(internals, input),
    startEmailUpdate: () => startEmailUpdate(internals),
    cancelEmailUpdate: () => cancelEmailUpdate(internals),
    setNewEmail: (input) => setNewEmail(internals, input),
    sendEmailUpdateCode: () => sendEmailUpdateCode(internals),
    verifyEmailUpdate: (input) => verifyEmailUpdate(internals, input),
    startPhoneUpdate: () => startPhoneUpdate(internals),
    cancelPhoneUpdate: () => cancelPhoneUpdate(internals),
    setNewPhoneNumber: (input) => setNewPhoneNumber(internals, input),
    sendPhoneUpdateCode: () => sendPhoneUpdateCode(internals),
    verifyPhoneUpdate: (input) => verifyPhoneUpdate(internals, input),
    signOut: (input) => signOut(internals, input),
    setLocale: (locale) => {
      internals.locale = locale
    },
    clearToken: () => internals.tokenStore.clear(),
    decodeToken
  }
}
