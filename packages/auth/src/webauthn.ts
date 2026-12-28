import { constantTimeCompare } from "./crypto"
import type { Server } from "./server"
import {
  type Authenticator,
  type Client,
  clientTypeWebauthnCreate,
  clientTypeWebauthnGet,
  compareRelyingPartyIdAgainstHash,
  credentialProtectionPolicyUndefined,
  credentialProtectionPolicyUserVerificationRequired
} from "./webauthn/parse"

export function validatePasskeyRegistrationWebauthnAuthenticator(
  server: Server,
  webauthnAuthenticator: Authenticator
): void {
  if (!webauthnAuthenticator.attestedCredentialDefined) {
    throw new Error("attested credential not defined")
  }

  if (!webauthnAuthenticator.userPresent) {
    throw new Error("user not present")
  }

  if (!webauthnAuthenticator.userVerified) {
    throw new Error("user not verified")
  }

  if (!webauthnAuthenticator.backupEligible && webauthnAuthenticator.backedUp) {
    throw new Error("invalid backup state")
  }

  if (!compareRelyingPartyIdAgainstHash(webauthnAuthenticator, server.webauthnRelyingPartyId)) {
    throw new Error("invalid relying party id hash")
  }

  if (
    webauthnAuthenticator.credentialProtectionPolicy !== credentialProtectionPolicyUndefined &&
    webauthnAuthenticator.credentialProtectionPolicy !==
      credentialProtectionPolicyUserVerificationRequired
  ) {
    throw new Error("invalid credential protection policy")
  }
}

export function validatePasskeyRegistrationWebauthnClient(
  server: Server,
  webauthnClient: Client,
  challenge: Uint8Array
): void {
  if (webauthnClient.type !== clientTypeWebauthnCreate) {
    throw new Error("invalid client type")
  }

  if (webauthnClient.origin !== server.origin) {
    throw new Error("invalid origin")
  }

  if (!constantTimeCompare(webauthnClient.challenge, challenge)) {
    throw new Error("invalid challenge")
  }

  if (webauthnClient.crossOrigin) {
    throw new Error("cross origin")
  }
}

export function validatePasskeyVerificationWebauthnAuthenticator(
  server: Server,
  webauthnAuthenticator: Authenticator
): void {
  if (webauthnAuthenticator.attestedCredentialDefined) {
    throw new Error("attested credential defined")
  }

  if (!webauthnAuthenticator.userPresent) {
    throw new Error("user not present")
  }

  if (!webauthnAuthenticator.userVerified) {
    throw new Error("user not verified")
  }

  if (!webauthnAuthenticator.backupEligible && webauthnAuthenticator.backedUp) {
    throw new Error("invalid backup state")
  }

  if (!compareRelyingPartyIdAgainstHash(webauthnAuthenticator, server.webauthnRelyingPartyId)) {
    throw new Error("invalid relying party id hash")
  }

  if (webauthnAuthenticator.credentialProtectionPolicy !== credentialProtectionPolicyUndefined) {
    throw new Error("invalid credential protection policy")
  }
}

// The credential already shows whose passkey it is. The handle has to be the same user's, if the browser
// sent the one it got.
export function isPasskeyOwner(
  { webauthnUserHandle }: { webauthnUserHandle: string },
  returnedUserHandle: Uint8Array | null
): boolean {
  return (
    returnedUserHandle === null ||
    constantTimeCompare(new TextEncoder().encode(webauthnUserHandle), returnedUserHandle)
  )
}

export function validatePasskeyVerificationWebauthnClient(
  server: Server,
  webauthnClient: Client,
  challenge: Uint8Array
): void {
  if (webauthnClient.type !== clientTypeWebauthnGet) {
    throw new Error("invalid client type")
  }

  if (webauthnClient.origin !== server.origin) {
    throw new Error("invalid origin")
  }

  if (!constantTimeCompare(webauthnClient.challenge, challenge)) {
    throw new Error("invalid challenge")
  }

  if (webauthnClient.crossOrigin) {
    throw new Error("cross origin")
  }
}
