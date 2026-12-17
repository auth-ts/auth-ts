import type { EndpointRegistry } from "../core/endpoint-registry"
import { getDiscoveryDocs } from "../endpoints/.well-known/openid-configuration"
import { callbackProviderDocs } from "../endpoints/callback/$provider"
import { getProviderTokenDocs } from "../endpoints/identities/$id/token"
import { connectProviderDocs } from "../endpoints/identities/connect/$provider"
import { getJwksDocs } from "../endpoints/jwks"
import {
  cancelPasswordResetDocs,
  setPasswordResetNewPasswordDocs,
  startPasswordResetDocs,
  verifyPasswordResetDocs
} from "../endpoints/reset-password"
import { revokeSessionDocs } from "../endpoints/sessions/$id"
import {
  cancelSessionRevocationDocs,
  startSessionRevocationDocs
} from "../endpoints/sessions/revoke"
import { cancelSignInDocs } from "../endpoints/sign-in/cancel"
import { signInWithCodeDocs } from "../endpoints/sign-in/code"
import { signInAsGuestDocs } from "../endpoints/sign-in/guest"
import {
  cancelPasskeySignInDocs,
  signInWithPasskeyDocs,
  startPasskeySignInDocs
} from "../endpoints/sign-in/passkey"
import {
  setSignupPasswordDocs,
  signInWithPasswordDocs
} from "../endpoints/sign-in/password"
import { signInWithProviderDocs } from "../endpoints/sign-in/provider/$provider"
import { sendSignInCodeDocs } from "../endpoints/sign-in/send-code"
import { signOutDocs } from "../endpoints/sign-out"
import { getTokenDocs } from "../endpoints/token"
import {
  cancelUserDeletionDocs,
  deleteUserDocs,
  startUserDeletionDocs,
  updateUserDocs
} from "../endpoints/user"
import {
  cancelEmailUpdateDocs,
  cancelPhoneUpdateDocs,
  sendEmailUpdateCodeDocs,
  sendPhoneUpdateCodeDocs,
  setNewEmailAddressDocs,
  setNewPhoneNumberDocs,
  startEmailUpdateDocs,
  startPhoneUpdateDocs,
  verifyEmailUpdateDocs,
  verifyPhoneUpdateDocs
} from "../endpoints/user/identifier-update"
import {
  cancelPasskeyDeletionDocs,
  cancelPasskeyRegistrationDocs,
  deletePasskeyDocs,
  listPasskeysDocs,
  setPasskeyNameDocs,
  setPasskeyWebauthnCredentialDocs,
  startPasskeyDeletionDocs,
  startPasskeyRegistrationDocs
} from "../endpoints/user/passkeys"
import { hasPasswordDocs } from "../endpoints/user/password"
import {
  cancelPasswordUpdateDocs,
  setPasswordUpdateNewPasswordDocs,
  startPasswordUpdateDocs
} from "../endpoints/user/update-password"
import {
  cancelIdentityVerificationDocs,
  revokeIdentityCodeDocs,
  sendIdentityCodeDocs,
  verifyIdentityDocs,
  verifyIdentityWithPasskeyDocs,
  verifyIdentityWithPasswordDocs
} from "../endpoints/user/verify"
import { listUsersDocs } from "../endpoints/users"
import { switchUserDocs } from "../endpoints/users/switch"
import type { AnyEndpointDocs } from "./endpoint-docs"

// Declared here rather than beside their endpoints: both serve this document,
// so a docs const in their own file would close an import cycle.
const getOpenAPIDocumentDocs: AnyEndpointDocs = {
  description: "Matches this server's own configuration.",
  tag: "Discovery",
  auth: "none",
  responses: {
    200: { description: "The OpenAPI document.", schema: { type: "object" } }
  }
}

const getReferenceDocs: AnyEndpointDocs = {
  tag: "Discovery",
  auth: "none",
  responses: {
    200: { description: "The reference page.", contentType: "text/html" }
  }
}

/**
 * Each endpoint's OpenAPI metadata, keyed the way the registry is.
 *
 * A separate table rather than a field on the endpoint, so the metadata is a
 * distinct export a bundler can drop for consumers who never serve the
 * document. It still lives beside `run`, in the endpoint's own file. The mapped
 * type is what makes a forgotten endpoint a build error rather than a gap.
 */
export const endpointDocs: {
  [Name in keyof EndpointRegistry]: AnyEndpointDocs
} = {
  sendSignInCode: sendSignInCodeDocs,
  getToken: getTokenDocs,
  signInWithCode: signInWithCodeDocs,
  cancelSignIn: cancelSignInDocs,
  startPasskeySignIn: startPasskeySignInDocs,
  cancelPasskeySignIn: cancelPasskeySignInDocs,
  signInWithPasskey: signInWithPasskeyDocs,
  signInWithPassword: signInWithPasswordDocs,
  setSignupPassword: setSignupPasswordDocs,
  startPasswordReset: startPasswordResetDocs,
  cancelPasswordReset: cancelPasswordResetDocs,
  verifyPasswordReset: verifyPasswordResetDocs,
  setPasswordResetNewPassword: setPasswordResetNewPasswordDocs,
  signOut: signOutDocs,
  updateUser: updateUserDocs,
  startUserDeletion: startUserDeletionDocs,
  cancelUserDeletion: cancelUserDeletionDocs,
  deleteUser: deleteUserDocs,
  sendIdentityCode: sendIdentityCodeDocs,
  revokeIdentityCode: revokeIdentityCodeDocs,
  verifyIdentity: verifyIdentityDocs,
  verifyIdentityWithPasskey: verifyIdentityWithPasskeyDocs,
  verifyIdentityWithPassword: verifyIdentityWithPasswordDocs,
  cancelIdentityVerification: cancelIdentityVerificationDocs,
  startEmailUpdate: startEmailUpdateDocs,
  cancelEmailUpdate: cancelEmailUpdateDocs,
  setNewEmailAddress: setNewEmailAddressDocs,
  sendEmailUpdateCode: sendEmailUpdateCodeDocs,
  verifyEmailUpdate: verifyEmailUpdateDocs,
  startPhoneUpdate: startPhoneUpdateDocs,
  cancelPhoneUpdate: cancelPhoneUpdateDocs,
  setNewPhoneNumber: setNewPhoneNumberDocs,
  sendPhoneUpdateCode: sendPhoneUpdateCodeDocs,
  verifyPhoneUpdate: verifyPhoneUpdateDocs,
  startSessionRevocation: startSessionRevocationDocs,
  cancelSessionRevocation: cancelSessionRevocationDocs,
  revokeSession: revokeSessionDocs,
  listPasskeys: listPasskeysDocs,
  startPasskeyRegistration: startPasskeyRegistrationDocs,
  cancelPasskeyRegistration: cancelPasskeyRegistrationDocs,
  setPasskeyWebauthnCredential: setPasskeyWebauthnCredentialDocs,
  setPasskeyName: setPasskeyNameDocs,
  startPasskeyDeletion: startPasskeyDeletionDocs,
  cancelPasskeyDeletion: cancelPasskeyDeletionDocs,
  deletePasskey: deletePasskeyDocs,
  hasPassword: hasPasswordDocs,
  startPasswordUpdate: startPasswordUpdateDocs,
  cancelPasswordUpdate: cancelPasswordUpdateDocs,
  setPasswordUpdateNewPassword: setPasswordUpdateNewPasswordDocs,
  listUsers: listUsersDocs,
  switchUser: switchUserDocs,
  signInAsGuest: signInAsGuestDocs,
  signInWithProvider: signInWithProviderDocs,
  callbackProvider: callbackProviderDocs,
  connectProvider: connectProviderDocs,
  getProviderToken: getProviderTokenDocs,
  getJwks: getJwksDocs,
  getDiscovery: getDiscoveryDocs,
  getOpenAPIDocument: getOpenAPIDocumentDocs,
  getReference: getReferenceDocs
}

/**
 * Each operation's one-line summary.
 *
 * The first line of the endpoint's own doc comment, less its full stop — a
 * summary is a label in a sidebar rather than a sentence. A test holds the two
 * together. It is copied rather than read because reading it means reading
 * source files, and no edge runtime can do that.
 */
export const summaries: { [Name in keyof EndpointRegistry]: string } = {
  sendSignInCode: "Send a sign in code",
  getToken: "Get an access token",
  signInWithCode: "Sign in with a code",
  cancelSignIn: "Cancel a sign in",
  startPasskeySignIn: "Start a passkey sign in",
  cancelPasskeySignIn: "Cancel a passkey sign in",
  signInWithPasskey: "Sign in with a passkey",
  signInWithPassword: "Sign in with a password",
  setSignupPassword: "Set the sign-up's password",
  startPasswordReset: "Start a password reset",
  cancelPasswordReset: "Cancel a password reset",
  verifyPasswordReset: "Verify a password reset",
  setPasswordResetNewPassword: "Set the reset's new password",
  signOut: "Sign out",
  updateUser: "Update the current user",
  startUserDeletion: "Start deleting the current user",
  cancelUserDeletion: "Cancel deleting the current user",
  deleteUser: "Delete the current user",
  sendIdentityCode: "Send an identity code",
  revokeIdentityCode: "Revoke an identity code",
  verifyIdentity: "Verify identity",
  verifyIdentityWithPasskey: "Verify identity with a passkey",
  verifyIdentityWithPassword: "Verify identity with a password",
  cancelIdentityVerification: "Cancel an identity verification",
  startEmailUpdate: "Start an email update",
  cancelEmailUpdate: "Cancel an email update",
  setNewEmailAddress: "Set the new email address",
  sendEmailUpdateCode: "Send an email update code",
  verifyEmailUpdate: "Verify an email update",
  startPhoneUpdate: "Start a phone update",
  cancelPhoneUpdate: "Cancel a phone update",
  setNewPhoneNumber: "Set the new phone number",
  sendPhoneUpdateCode: "Send a phone update code",
  verifyPhoneUpdate: "Verify a phone update",
  startSessionRevocation: "Start revoking a session",
  cancelSessionRevocation: "Cancel revoking a session",
  revokeSession: "Revoke a session",
  listPasskeys: "List the user's passkeys",
  startPasskeyRegistration: "Start registering a passkey",
  cancelPasskeyRegistration: "Cancel registering a passkey",
  setPasskeyWebauthnCredential: "Set the passkey's credential",
  setPasskeyName: "Name the passkey",
  startPasskeyDeletion: "Start deleting a passkey",
  cancelPasskeyDeletion: "Cancel deleting a passkey",
  deletePasskey: "Delete a passkey",
  hasPassword: "Check whether the user has a password",
  startPasswordUpdate: "Start a password update",
  cancelPasswordUpdate: "Cancel a password update",
  setPasswordUpdateNewPassword: "Set the update's new password",
  listUsers: "List the signed in users",
  switchUser: "Switch to another signed in user",
  signInAsGuest: "Sign in as a guest",
  signInWithProvider: "Sign in with a provider",
  callbackProvider: "Provider callback",
  connectProvider: "Connect a provider",
  getProviderToken: "Get an access token for a provider",
  getJwks: "Get the public key set",
  getDiscovery: "Get the OIDC discovery document",
  getOpenAPIDocument: "Get the OpenAPI document",
  getReference: "Get the API reference"
}
