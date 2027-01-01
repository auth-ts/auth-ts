import { constantTimeCompare } from "./crypto"
import type { Condition } from "./database_adapter"
import type { PasskeyCredential } from "./passkey"
import { includesAlgorithm, type PasskeyPrompt } from "./passkey_algorithms"
import type { Server } from "./server"
import {
  type Authenticator,
  type Client,
  clientTypeWebauthnCreate,
  clientTypeWebauthnGet,
  compareRelyingPartyIdAgainstHash,
  credentialProtectionPolicyUndefined,
  credentialProtectionPolicyUserVerificationRequired,
  InvalidOrUnknownCOSEPublicKeyError,
  parseAuthenticatorData,
  parseClientDataJSON
} from "./webauthn/parse"

function validatePasskeyRegistrationWebauthnAuthenticator(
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

function validatePasskeyRegistrationWebauthnClient(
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

  // Even if it says that it isn't cross-origin.
  if (webauthnClient.crossOrigin || webauthnClient.topOrigin !== null) {
    throw new Error("cross origin")
  }
}

/** Checks what the browser returned for a new passkey. Sign-up, settings and recovery all use it. */
export function parsePasskeyRegistration(
  server: Server,
  { passkeyRegistrationChallenge, pubKeyCredParams }: PasskeyPrompt,
  webauthnAuthenticatorData: Uint8Array,
  webauthnClientDataJSON: Uint8Array
):
  | { credential: PasskeyCredential }
  | {
      errorCode:
        | "invalid_or_unsupported_public_key"
        | "invalid_webauthn_authenticator_data"
        | "invalid_webauthn_client_data_json"
    } {
  let webauthnAuthenticator

  try {
    webauthnAuthenticator = parseAuthenticatorData(webauthnAuthenticatorData)
    validatePasskeyRegistrationWebauthnAuthenticator(server, webauthnAuthenticator)
  } catch (error) {
    return {
      errorCode:
        error instanceof InvalidOrUnknownCOSEPublicKeyError
          ? "invalid_or_unsupported_public_key"
          : "invalid_webauthn_authenticator_data"
    }
  }

  if (passkeyRegistrationChallenge === null || pubKeyCredParams === null) {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  try {
    validatePasskeyRegistrationWebauthnClient(
      server,
      parseClientDataJSON(webauthnClientDataJSON),
      passkeyRegistrationChallenge
    )
  } catch {
    return { errorCode: "invalid_webauthn_client_data_json" }
  }

  // The browser should have chosen one of these.
  return includesAlgorithm(pubKeyCredParams, webauthnAuthenticator.attestedCredential!.algorithm)
    ? { credential: createPasskeyCredential(webauthnAuthenticator) }
    : { errorCode: "invalid_or_unsupported_public_key" }
}

/** What is saved of a new passkey. Only for a valid registration. */
function createPasskeyCredential({
  attestedCredential,
  backupEligible,
  signCount
}: Authenticator): PasskeyCredential {
  const { credentialId, cosePublicKey, aaguid } = attestedCredential!

  return {
    webauthnCredentialId: credentialId,
    cosePublicKey,
    webauthnAuthenticatorId: aaguid,
    backupEligible,
    signCount
  }
}

export function validatePasskeyVerificationWebauthnAuthenticator(
  server: Server,
  webauthnAuthenticator: Authenticator,
  passkey: Pick<PasskeyCredential, "backupEligible">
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

  if (webauthnAuthenticator.backupEligible !== passkey.backupEligible) {
    throw new Error("backup eligibility changed")
  }

  if (webauthnAuthenticator.credentialProtectionPolicy !== credentialProtectionPolicyUndefined) {
    throw new Error("invalid credential protection policy")
  }
}

/**
 * Which saved counters a new one can follow. It has to be higher. Otherwise there may be a copy of
 * the passkey, but its authenticator can also have a bug, or an older request can arrive later. An
 * authenticator that doesn't count always sends 0.
 */
export function createSignCountCondition(signCount: number): Condition<number, never> {
  return signCount === 0 ? 0 : { lt: signCount }
}

/** The database compares it again when it's saved, because another request can use the same one. */
export function isNextSignCount(passkey: { signCount: number }, signCount: number): boolean {
  return signCount > passkey.signCount || (signCount === 0 && passkey.signCount === 0)
}

// The credential already shows whose passkey it is. The handle has to be the same user's. Only a sign-in
// always has one, because security keys can leave it out when the page asked for certain passkeys.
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

  // Even if it says that it isn't cross-origin.
  if (webauthnClient.crossOrigin || webauthnClient.topOrigin !== null) {
    throw new Error("cross origin")
  }
}
