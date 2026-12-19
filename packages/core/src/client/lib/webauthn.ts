import { base64urlToBytes, bytesToBase64url } from "../../shared/base64url"

/** What a passkey signed, as base64url. */
export interface WebauthnAssertion {
  /** `credential.rawId`. */
  webauthnCredentialId: string
  /** `credential.response.authenticatorData`. */
  webauthnAuthenticatorData: string
  /** `credential.response.clientDataJSON`. */
  webauthnClientDataJSON: string
  /** `credential.response.signature`. */
  webauthnSignature: string
}

/** What a passkey is asked to sign. */
export interface WebauthnGetOptions {
  /** Base64url. */
  challenge: string
  /** Base64url credential ids. Absent for sign-in. */
  allowCredentialIds?: string[]
  /** Offers passkeys in a field's autofill. */
  mediation?: "conditional"
  /** The client's `passkey.relyingPartyId`, when set. */
  relyingPartyId?: string
  signal: AbortSignal
}

/** What a new passkey is created with. */
export interface WebauthnCreateOptions {
  /** The user handle, UTF-8 encoded. */
  userId: string
  /** Labels the passkey in the authenticator. */
  userName: string
  /** Shown by the authenticator. */
  relyingPartyName?: string
  /** The client's `passkey.relyingPartyId`, when set. */
  relyingPartyId?: string
  /** Base64url credential ids the user already has. */
  excludeCredentialIds: string[]
  signal: AbortSignal
}

/** Runs passkey ceremonies in a native app. */
export interface WebauthnAdapter {
  get(options: WebauthnGetOptions): Promise<WebauthnAssertion>
  /** Resolves to base64url authenticator data. */
  create(options: WebauthnCreateOptions): Promise<string>
}

function decode(value: string) {
  const bytes = base64urlToBytes(value)
  if (!bytes) throw new TypeError("Expected a base64url value.")

  return bytes
}

const descriptors = (ids: string[]) =>
  ids.map((id) => ({ id: decode(id), type: "public-key" as const }))

/** `navigator.credentials`, with the options the server expects. */
export const browserWebauthn: WebauthnAdapter = {
  async get({
    challenge,
    allowCredentialIds,
    mediation,
    relyingPartyId,
    signal
  }) {
    if (
      mediation === "conditional" &&
      !(await PublicKeyCredential.isConditionalMediationAvailable?.())
    ) {
      throw new DOMException(
        "Passkey autofill is not available in this browser.",
        "NotSupportedError"
      )
    }

    const credential = (await navigator.credentials.get({
      publicKey: {
        challenge: decode(challenge),
        ...(relyingPartyId ? { rpId: relyingPartyId } : {}),
        userVerification: "required",
        ...(mediation ? {} : { timeout: 5 * 60 * 1000 }),
        ...(allowCredentialIds
          ? { allowCredentials: descriptors(allowCredentialIds) }
          : {})
      },
      ...(mediation ? { mediation } : {}),
      signal
    })) as PublicKeyCredential
    const response = credential.response as AuthenticatorAssertionResponse

    return {
      webauthnCredentialId: bytesToBase64url(new Uint8Array(credential.rawId)),
      webauthnAuthenticatorData: bytesToBase64url(
        new Uint8Array(response.authenticatorData)
      ),
      webauthnClientDataJSON: bytesToBase64url(
        new Uint8Array(response.clientDataJSON)
      ),
      webauthnSignature: bytesToBase64url(new Uint8Array(response.signature))
    }
  },

  async create({
    userId,
    userName,
    relyingPartyName,
    relyingPartyId,
    excludeCredentialIds,
    signal
  }) {
    const id = relyingPartyId ?? new URL(window.location.href).hostname
    const credential = (await navigator.credentials.create({
      publicKey: {
        // Identity was verified; no challenge is checked
        challenge: new Uint8Array(0),
        rp: { name: relyingPartyName ?? id, id },
        user: {
          id: new TextEncoder().encode(userId),
          name: userName,
          displayName: userName
        },
        pubKeyCredParams: [-8, -7, -257].map((alg) => ({
          type: "public-key",
          alg
        })),
        excludeCredentials: descriptors(excludeCredentialIds),
        authenticatorSelection: {
          residentKey: "required",
          requireResidentKey: true,
          userVerification: "required"
        },
        attestation: "none",
        // credProtect is missing from lib.dom
        extensions: {
          credentialProtectionPolicy: "userVerificationRequired",
          enforceCredentialProtectionPolicy: false
        } as AuthenticationExtensionsClientInputs
      },
      signal
    })) as PublicKeyCredential
    const response = credential.response as AuthenticatorAttestationResponse

    return bytesToBase64url(new Uint8Array(response.getAuthenticatorData()))
  }
}

/** The adapter and the pending ceremony. */
export interface WebauthnState {
  config: { webauthn?: WebauthnAdapter }
  webauthnRequest?: AbortController
}

/** Runs one ceremony, aborting the one before. */
export async function runWebauthn<Result>(
  state: WebauthnState,
  signal: AbortSignal | undefined,
  run: (webauthn: WebauthnAdapter, signal: AbortSignal) => Promise<Result>,
  timeout?: number
) {
  const webauthn =
    state.config.webauthn ??
    (globalThis.navigator?.credentials ? browserWebauthn : undefined)
  if (!webauthn) {
    throw new Error(
      "Passkeys need navigator.credentials. Elsewhere, pass `webauthn` to createAuthClient."
    )
  }

  // An aborted caller must not cancel another's
  if (signal?.aborted) {
    throw signal.reason ?? new Error("The passkey prompt was aborted.")
  }

  // Browsers refuse a second pending request
  state.webauthnRequest?.abort()
  const controller = new AbortController()
  state.webauthnRequest = controller
  const abort = () => controller.abort(signal?.reason)
  signal?.addEventListener("abort", abort)
  const timer =
    timeout === undefined
      ? undefined
      : setTimeout(() => controller.abort(), timeout)

  try {
    const result = await run(webauthn, controller.signal)
    // Native adapters may ignore the signal
    if (controller.signal.aborted)
      throw (
        controller.signal.reason ?? new Error("The passkey prompt was aborted.")
      )
    return result
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", abort)
  }
}
