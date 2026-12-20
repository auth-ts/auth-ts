import { getDiscovery } from "../endpoints/.well-known/openid-configuration"
import { callbackProvider } from "../endpoints/callback/$provider"
import { deleteIdentity } from "../endpoints/identities/$id"
import { getProviderToken } from "../endpoints/identities/$id/token"
import {
  cancelProviderConnection,
  startProviderConnection
} from "../endpoints/identities/connect"
import { connectProvider } from "../endpoints/identities/connect/$provider"
import {
  cancelIdentityDeletion,
  startIdentityDeletion
} from "../endpoints/identities/delete"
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
import { signOut, signOutAllDevices } from "../endpoints/sign-out"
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
  setNewEmail,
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
  getWebauthnCredentialIds,
  listPasskeys,
  setPasskeyName,
  setPasskeyWebauthnCredential,
  startPasskeyDeletion,
  startPasskeyRegistration
} from "../endpoints/user/passkeys"
import {
  cancelPasswordUpdate,
  setPasswordUpdateNewPassword,
  startPasswordUpdate
} from "../endpoints/user/update-password"
import {
  cancelUsernameUpdate,
  setNewUsername,
  startUsernameUpdate
} from "../endpoints/user/update-username"
import {
  cancelIdentityVerification,
  revokeIdentityCode,
  sendIdentityCode,
  verifyIdentity,
  verifyIdentityWithPasskey,
  verifyIdentityWithPassword,
  verifyIdentityWithProvider
} from "../endpoints/user/verify"
import { listUsers } from "../endpoints/users"
import { switchUser } from "../endpoints/users/switch"

/** Every action and route, keyed by its callable name. */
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
  signOutAllDevices,
  updateUser,
  startUserDeletion,
  cancelUserDeletion,
  deleteUser,
  sendIdentityCode,
  revokeIdentityCode,
  verifyIdentity,
  verifyIdentityWithPasskey,
  verifyIdentityWithPassword,
  verifyIdentityWithProvider,
  cancelIdentityVerification,
  startEmailUpdate,
  cancelEmailUpdate,
  setNewEmail,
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
  getWebauthnCredentialIds,
  startPasskeyRegistration,
  cancelPasskeyRegistration,
  setPasskeyWebauthnCredential,
  setPasskeyName,
  startPasskeyDeletion,
  cancelPasskeyDeletion,
  deletePasskey,
  startPasswordUpdate,
  cancelPasswordUpdate,
  setPasswordUpdateNewPassword,
  startUsernameUpdate,
  cancelUsernameUpdate,
  setNewUsername,
  listUsers,
  switchUser,
  signInAsGuest,
  signInWithProvider,
  callbackProvider,
  startProviderConnection,
  cancelProviderConnection,
  connectProvider,
  startIdentityDeletion,
  cancelIdentityDeletion,
  deleteIdentity,
  getProviderToken,
  getJwks,
  getDiscovery,
  getOpenAPIDocument,
  getReference
} as const

/** The registry's shape. */
export type EndpointRegistry = typeof endpointRegistry
