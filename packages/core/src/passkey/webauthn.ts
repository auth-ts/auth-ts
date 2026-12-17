import type { AuthPasskey } from "../core/auth-database"
import type { AuthInternals } from "../core/auth-internals"
import { AuthApiError } from "../http/auth-api-error"
import { getBaseURL } from "../lib/get-base-url"
import { constantTimeEqual } from "../lib/hash"
import { selectOne } from "../lib/select-one"
import { base64urlToBytes, bytesToBase64url } from "../shared/base64url"
import {
  InvalidOrUnknownCosePublicKeyError,
  verifyAssertionSignatureWithCosePublicKey
} from "../webauthn/cose"
import type { WebauthnAuthenticator } from "../webauthn/parse"
import {
  CREDENTIAL_PROTECTION_POLICY_UNDEFINED,
  CREDENTIAL_PROTECTION_POLICY_USER_VERIFICATION_REQUIRED,
  parseAuthenticatorData,
  parseClientDataJSON
} from "../webauthn/parse"

/** What the relying party is derived from. */
export interface WebauthnRequestInput {
  headers?: Headers
  /** The request's URL. Needed without `baseURL`. */
  requestURL?: string
}

/** An assertion. Every value is base64url. */
export interface WebauthnAssertionInput extends WebauthnRequestInput {
  /** `credential.rawId`. */
  webauthnCredentialId: string
  /** `credential.response.authenticatorData`. */
  webauthnAuthenticatorData: string
  /** `credential.response.clientDataJSON`. */
  webauthnClientDataJSON: string
  /** `credential.response.signature`. */
  webauthnSignature: string
}

/** How an assertion body is documented. */
export const WEBAUTHN_ASSERTION_SCHEMA = {
  webauthnCredentialId: {
    type: "string",
    description: "`credential.rawId`, base64url."
  },
  webauthnAuthenticatorData: {
    type: "string",
    description: "`credential.response.authenticatorData`, base64url."
  },
  webauthnClientDataJSON: {
    type: "string",
    description: "`credential.response.clientDataJSON`, base64url."
  },
  webauthnSignature: {
    type: "string",
    description: "`credential.response.signature`, base64url."
  }
} as const

/** The body keys of an assertion. */
export const WEBAUTHN_ASSERTION_FIELDS = [
  "webauthnCredentialId",
  "webauthnAuthenticatorData",
  "webauthnClientDataJSON",
  "webauthnSignature"
] as const

/** 32 random bytes, as base64url. */
export const generateWebauthnChallenge = () =>
  bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)))

/** The bytes of a base64url body field. */
export function requireWebauthnBytes(value: unknown, field: string) {
  const bytes =
    typeof value === "string" && value.length > 0
      ? base64urlToBytes(value)
      : null
  if (!bytes) {
    throw new AuthApiError("invalidField", {
      message: `${field} must be base64url.`
    })
  }

  return bytes
}

/** A passkey's expected origin and RP ID. */
export function webauthnRelyingParty(
  internals: AuthInternals,
  input: WebauthnRequestInput
) {
  const { origin, hostname } = new URL(
    getBaseURL(internals.config, input.requestURL, input.headers)
  )

  return { origin, id: hostname }
}

async function sharedAuthenticatorChecks(
  authenticator: WebauthnAuthenticator,
  relyingPartyId: string
) {
  const relyingPartyIdHash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(relyingPartyId)
  )

  return (
    authenticator.userPresent &&
    authenticator.userVerified &&
    (authenticator.backupEligible || !authenticator.backedUp) &&
    constantTimeEqual(
      authenticator.relyingPartyIdHash,
      new Uint8Array(relyingPartyIdHash)
    )
  )
}

/** The credential in a registration's authenticator data. */
export async function parsePasskeyRegistration(
  internals: AuthInternals,
  input: WebauthnRequestInput & { webauthnAuthenticatorData: string }
) {
  const authenticatorData = requireWebauthnBytes(
    input.webauthnAuthenticatorData,
    "webauthnAuthenticatorData"
  )
  let authenticator: WebauthnAuthenticator
  try {
    authenticator = parseAuthenticatorData(authenticatorData)
  } catch (error) {
    throw new AuthApiError(
      error instanceof InvalidOrUnknownCosePublicKeyError
        ? "invalidOrUnsupportedPublicKey"
        : "invalidWebauthnAuthenticatorData"
    )
  }

  const { attestedCredential, credentialProtectionPolicy } = authenticator
  if (
    !attestedCredential ||
    !(await sharedAuthenticatorChecks(
      authenticator,
      webauthnRelyingParty(internals, input).id
    )) ||
    (credentialProtectionPolicy !== CREDENTIAL_PROTECTION_POLICY_UNDEFINED &&
      credentialProtectionPolicy !==
        CREDENTIAL_PROTECTION_POLICY_USER_VERIFICATION_REQUIRED)
  ) {
    throw new AuthApiError("invalidWebauthnAuthenticatorData")
  }

  return {
    passkeyWebauthnCredentialId: bytesToBase64url(
      attestedCredential.credentialId
    ),
    passkeyCosePublicKey: bytesToBase64url(attestedCredential.cosePublicKey),
    passkeyWebauthnAuthenticatorId: bytesToBase64url(attestedCredential.aaguid)
  }
}

/** Whether the passkey signed this challenge here. */
export async function verifyPasskeyAssertion(
  internals: AuthInternals,
  input: WebauthnAssertionInput,
  passkey: AuthPasskey,
  challenge: string | null
) {
  const authenticatorData = requireWebauthnBytes(
    input.webauthnAuthenticatorData,
    "webauthnAuthenticatorData"
  )
  const clientDataJSON = requireWebauthnBytes(
    input.webauthnClientDataJSON,
    "webauthnClientDataJSON"
  )
  const signature = requireWebauthnBytes(
    input.webauthnSignature,
    "webauthnSignature"
  )
  const cosePublicKey = base64urlToBytes(passkey.cosePublicKey)
  const expectedChallenge = challenge ? base64urlToBytes(challenge) : null
  if (!cosePublicKey || !expectedChallenge) {
    throw new Error("a stored WebAuthn value is not base64url")
  }
  const relyingParty = webauthnRelyingParty(internals, input)

  let authenticator: WebauthnAuthenticator
  try {
    authenticator = parseAuthenticatorData(authenticatorData)
  } catch {
    throw new AuthApiError("invalidWebauthnAuthenticatorData")
  }
  if (
    authenticator.attestedCredential ||
    !(await sharedAuthenticatorChecks(authenticator, relyingParty.id)) ||
    authenticator.credentialProtectionPolicy !==
      CREDENTIAL_PROTECTION_POLICY_UNDEFINED
  ) {
    throw new AuthApiError("invalidWebauthnAuthenticatorData")
  }

  let client: ReturnType<typeof parseClientDataJSON>
  try {
    client = parseClientDataJSON(clientDataJSON)
  } catch {
    throw new AuthApiError("invalidWebauthnClientDataJSON")
  }
  if (
    client.type !== "webauthn.get" ||
    client.origin !== relyingParty.origin ||
    !constantTimeEqual(client.challenge, expectedChallenge) ||
    client.crossOrigin
  ) {
    throw new AuthApiError("invalidWebauthnAuthenticatorData")
  }

  return verifyAssertionSignatureWithCosePublicKey(
    cosePublicKey,
    signature,
    authenticatorData,
    clientDataJSON
  )
}

/** The passkey with a credential id. */
export async function selectPasskeyByWebauthnCredentialId(
  internals: AuthInternals,
  webauthnCredentialId: string
) {
  const passkey = await selectOne(internals, "passkeys", {
    webauthnCredentialId: {
      eq: bytesToBase64url(
        requireWebauthnBytes(webauthnCredentialId, "webauthnCredentialId")
      )
    }
  })
  if (!passkey) throw new AuthApiError("passkeyNotFound")

  return passkey
}
