import { ItemNotFoundError } from "./errors"
import type { SharedServer } from "./server"
import { getCOSEAlgorithmId, parseCOSEPublicKey, passkeyAlgorithms } from "./webauthn/cose"
import { generateChallenge } from "./webauthn/parse"

/** How a passkey signs. */
export type PasskeyAlgorithm = "ML-DSA-65" | "ML-DSA-44" | "ML-DSA-87" | "ES384" | "RS256" | "ES256"

/** An entry of `pubKeyCredParams` for `navigator.credentials.create`. */
export interface PasskeyCredentialParameters {
  type: "public-key"
  alg: number
}

/** What a page needs to create a passkey. Both are null when it can't. */
export interface PasskeyPrompt {
  passkeyRegistrationChallenge: Uint8Array | null
  /** For `navigator.credentials.create`, next to the challenge. */
  pubKeyCredParams: PasskeyCredentialParameters[] | null
}

const randomLength = 32

/** Later changes to the default or the types never add to a list that the app chose. */
export function resolvePasskeyAlgorithms(
  algorithms: readonly PasskeyAlgorithm[] = passkeyAlgorithms
): PasskeyAlgorithm[] {
  const name = "passkey.registrationAlgorithms"

  if (!Array.isArray(algorithms) || algorithms.length < 1) {
    throw new Error(`${name} must be a list with at least one algorithm`)
  }

  // JavaScript can also leave holes in a list.
  const list = Array.from(algorithms as readonly PasskeyAlgorithm[])

  if (!list.every((algorithm) => passkeyAlgorithms.includes(algorithm))) {
    throw new Error(`${name} can only have ${passkeyAlgorithms.join(", ")}`)
  }

  if (new Set(list).size < list.length) {
    throw new Error(`${name} can't have the same algorithm twice`)
  }

  return list
}

/**
 * Random bytes, and then the COSE ID of each algorithm that this attempt offers, in two bytes. The
 * attempt keeps them in its challenge, so a new configuration can't add to them.
 */
export function createRegistrationChallenge(server: SharedServer): Uint8Array {
  const algorithms = server.passkeyRegistrationAlgorithms
  const challenge = new Uint8Array(randomLength + algorithms.length * 2)
  const view = new DataView(challenge.buffer)
  challenge.set(generateChallenge())

  for (const [index, algorithm] of algorithms.entries()) {
    view.setInt16(randomLength + index * 2, getCOSEAlgorithmId(algorithm))
  }

  return challenge
}

/** For another prompt of the same attempt. It offers the same algorithms. */
export function replaceRegistrationChallenge(challenge: Uint8Array): Uint8Array {
  const newChallenge = Uint8Array.from(challenge)
  newChallenge.set(generateChallenge())
  return newChallenge
}

/**
 * Offers what the attempt started with and the app still allows. Ends the attempt if nothing is left,
 * or if the passkey it already has isn't allowed any more. An empty list would make browsers use theirs.
 */
export function createPasskeyPrompt(
  server: SharedServer,
  challenge: Uint8Array | null,
  cosePublicKey: Uint8Array | null
): PasskeyPrompt {
  if (challenge === null) {
    return { passkeyRegistrationChallenge: null, pubKeyCredParams: null }
  }

  const view = new DataView(challenge.buffer, challenge.byteOffset, challenge.byteLength)
  const allowed = server.passkeyRegistrationAlgorithms.map(getCOSEAlgorithmId)
  const pubKeyCredParams: PasskeyCredentialParameters[] = []

  for (let offset = randomLength; offset < challenge.length; offset += 2) {
    const alg = view.getInt16(offset)

    if (allowed.includes(alg)) {
      pubKeyCredParams.push({ type: "public-key", alg })
    }
  }

  if (
    pubKeyCredParams.length < 1 ||
    (cosePublicKey !== null &&
      !includesAlgorithm(pubKeyCredParams, parseCOSEPublicKey(cosePublicKey).algorithm))
  ) {
    throw new ItemNotFoundError()
  }

  return { passkeyRegistrationChallenge: challenge, pubKeyCredParams }
}

export function includesAlgorithm(
  pubKeyCredParams: PasskeyCredentialParameters[],
  algorithm: PasskeyAlgorithm
): boolean {
  return pubKeyCredParams.some(({ alg }) => alg === getCOSEAlgorithmId(algorithm))
}
