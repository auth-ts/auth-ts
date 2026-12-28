export function encodeBase64(bytes: ArrayBuffer | Uint8Array): string {
  return new Uint8Array(bytes).toBase64()
}

export function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.fromBase64(encoded) as Uint8Array<ArrayBuffer>
}

export function getCredentialErrorMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    return "Request cancelled. Please try again."
  }

  if (error instanceof DOMException && error.name === "NotSupportedError") {
    return "Your device, password manager, or security key is not supported."
  }

  console.error(error)
  return "An unexpected error occurred. Please try again."
}

export async function createPasskeyCredential(
  challenge: string,
  webauthnUserHandle: string,
  username: string,
  excludeCredentialIds: string[]
): Promise<PublicKeyCredential> {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: decodeBase64(challenge),
      rp: { name: "auth.ts", id: window.location.hostname },
      user: {
        id: new TextEncoder().encode(webauthnUserHandle),
        name: username,
        displayName: username
      },
      pubKeyCredParams: [
        { type: "public-key", alg: -8 },
        { type: "public-key", alg: -7 },
        { type: "public-key", alg: -257 }
      ],
      excludeCredentials: excludeCredentialIds.map((id) => ({
        type: "public-key",
        id: decodeBase64(id)
      })),
      authenticatorSelection: {
        residentKey: "required",
        requireResidentKey: true,
        userVerification: "required"
      },
      attestation: "none",
      extensions: {
        credentialProtectionPolicy: "userVerificationRequired",
        enforceCredentialProtectionPolicy: false
      }
    }
  })

  return credential as PublicKeyCredential
}

export async function getPasskeyCredential(
  challenge: string,
  allowCredentialIds: string[] = []
): Promise<PublicKeyCredential | null> {
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: decodeBase64(challenge),
      allowCredentials: allowCredentialIds.map((id) => ({
        type: "public-key",
        id: decodeBase64(id)
      })),
      userVerification: "required",
      timeout: 5 * 60 * 1000
    }
  })

  return credential as PublicKeyCredential | null
}

export function getAssertionValues(credential: PublicKeyCredential) {
  const response = credential.response as AuthenticatorAssertionResponse
  return {
    webauthnCredentialId: encodeBase64(credential.rawId),
    webauthnAuthenticatorData: encodeBase64(response.authenticatorData),
    webauthnClientDataJSON: encodeBase64(response.clientDataJSON),
    webauthnSignature: encodeBase64(response.signature),
    // Security keys can leave it out when the page asked for certain passkeys.
    ...(response.userHandle !== null && { webauthnUserHandle: encodeBase64(response.userHandle) })
  }
}
