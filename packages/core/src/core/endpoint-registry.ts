import { getDiscovery } from "../endpoints/.well-known/openid-configuration"
import { callbackProvider } from "../endpoints/callback/$provider"
import { getProviderToken } from "../endpoints/identities/$id/token"
import { connectProvider } from "../endpoints/identities/connect/$provider"
import { getJwks } from "../endpoints/jwks"
import { getOpenAPIDocument } from "../endpoints/openapi"
import { getReference } from "../endpoints/reference"
import {
  cancelPasswordReset,
  setPasswordResetNewPassword,
  startPasswordReset,
  verifyPasswordReset
} from "../endpoints/reset-password"
import { revokeSession } from "../endpoints/sessions/$id"
import {
  cancelSessionRevocation,
  startSessionRevocation
} from "../endpoints/sessions/revoke"
import { cancelSignIn } from "../endpoints/sign-in/cancel"
import { signInWithCode } from "../endpoints/sign-in/code"
import { signInAsGuest } from "../endpoints/sign-in/guest"
import {
  cancelPasskeySignIn,
  signInWithPasskey,
  startPasskeySignIn
} from "../endpoints/sign-in/passkey"
import {
  setSignupPassword,
  signInWithPassword
} from "../endpoints/sign-in/password"
import { signInWithProvider } from "../endpoints/sign-in/provider/$provider"
import { sendSignInCode } from "../endpoints/sign-in/send-code"
import { signOut } from "../endpoints/sign-out"
import { getToken } from "../endpoints/token"
import {
  cancelUserDeletion,
  deleteUser,
  startUserDeletion,
  updateUser
} from "../endpoints/user"
import {
  cancelEmailUpdate,
  cancelPhoneUpdate,
  sendEmailUpdateCode,
  sendPhoneUpdateCode,
  setNewEmailAddress,
  setNewPhoneNumber,
  startEmailUpdate,
  startPhoneUpdate,
  verifyEmailUpdate,
  verifyPhoneUpdate
} from "../endpoints/user/identifier-update"
import {
  cancelPasskeyDeletion,
  cancelPasskeyRegistration,
  deletePasskey,
  listPasskeys,
  setPasskeyName,
  setPasskeyWebauthnCredential,
  startPasskeyDeletion,
  startPasskeyRegistration
} from "../endpoints/user/passkeys"
import { hasPassword } from "../endpoints/user/password"
import {
  cancelPasswordUpdate,
  setPasswordUpdateNewPassword,
  startPasswordUpdate
} from "../endpoints/user/update-password"
import {
  cancelIdentityVerification,
  revokeIdentityCode,
  sendIdentityCode,
  verifyIdentity,
  verifyIdentityWithPasskey,
  verifyIdentityWithPassword
} from "../endpoints/user/verify"
import { listUsers } from "../endpoints/users"
import { switchUser } from "../endpoints/users/switch"

/**
 * Every endpoint, keyed by the name it is exposed under.
 *
 * One table, three consumers: the callables on `auth`, the handlers in
 * `auth.handlers`, and the dispatch table behind `auth.handler`.
 * Adding an endpoint here adds it to all three, which is the point — there is no
 * second list to forget.
 *
 * Keyed to match each endpoint's own exported const, so this file and the
 * endpoint's own file agree with no cross-reference needed.
 */
export const endpointRegistry = {
  sendSignInCode,
  getToken,
  signInWithCode,
  cancelSignIn,
  startPasskeySignIn,
  cancelPasskeySignIn,
  signInWithPasskey,
  signInWithPassword,
  setSignupPassword,
  startPasswordReset,
  cancelPasswordReset,
  verifyPasswordReset,
  setPasswordResetNewPassword,
  signOut,
  updateUser,
  startUserDeletion,
  cancelUserDeletion,
  deleteUser,
  sendIdentityCode,
  revokeIdentityCode,
  verifyIdentity,
  verifyIdentityWithPasskey,
  verifyIdentityWithPassword,
  cancelIdentityVerification,
  startEmailUpdate,
  cancelEmailUpdate,
  setNewEmailAddress,
  sendEmailUpdateCode,
  verifyEmailUpdate,
  startPhoneUpdate,
  cancelPhoneUpdate,
  setNewPhoneNumber,
  sendPhoneUpdateCode,
  verifyPhoneUpdate,
  startSessionRevocation,
  cancelSessionRevocation,
  revokeSession,
  listPasskeys,
  startPasskeyRegistration,
  cancelPasskeyRegistration,
  setPasskeyWebauthnCredential,
  setPasskeyName,
  startPasskeyDeletion,
  cancelPasskeyDeletion,
  deletePasskey,
  hasPassword,
  startPasswordUpdate,
  cancelPasswordUpdate,
  setPasswordUpdateNewPassword,
  listUsers,
  switchUser,
  signInAsGuest,
  signInWithProvider,
  callbackProvider,
  connectProvider,
  getProviderToken,
  getJwks,
  getDiscovery,
  getOpenAPIDocument,
  getReference
} as const

/** The registry's shape, used to type the derived surfaces. */
export type EndpointRegistry = typeof endpointRegistry
