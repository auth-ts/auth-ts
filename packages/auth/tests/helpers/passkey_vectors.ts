import { Buffer } from "node:buffer"
import { verify } from "node:crypto"
import type { PasskeyAlgorithm } from "../../src/index"
import {
  parseCOSEPublicKey,
  verifyAssertionSignatureWithCOSEPublicKey
} from "../../src/webauthn/cose"
import { parseAuthenticatorData } from "../../src/webauthn/parse"
import webauthn from "../vectors/webauthn.json"
import wycheproof from "../vectors/wycheproof.json"

export interface VectorCheck {
  name: string
  actual: () => unknown
  expected: unknown
}

const decode = (value: string) => new Uint8Array(Buffer.from(value, "base64"))

// The vectors have the key on its own. WebAuthn puts these around it.
const coseParts: Record<string, [start: string, end: string]> = {
  "ML-DSA-44": ["a3010703382f20590520", ""],
  "ML-DSA-65": ["a30107033830205907a0", ""],
  "ML-DSA-87": ["a3010703383120590a20", ""],
  RS256: ["a401030339010020590100", "2143010001"]
}

/** Runs on Node.js and on Workers. Reads and verifies with the code of the library. */
export function createVectorChecks(): VectorCheck[] {
  const checks: VectorCheck[] = []

  for (const [algorithm, { registration, assertion }] of Object.entries(webauthn.vectors)) {
    const readKey = () =>
      parseAuthenticatorData(decode(registration.authenticatorData)).attestedCredential!

    const verifyAssertion = (clientDataJSON: string) =>
      verifyAssertionSignatureWithCOSEPublicKey(
        readKey().cosePublicKey,
        decode(assertion.signature),
        decode(assertion.authenticatorData),
        decode(clientDataJSON)
      )

    checks.push(
      { name: `${algorithm} registration`, actual: () => readKey().algorithm, expected: algorithm },
      {
        name: `${algorithm} assertion`,
        actual: () => verifyAssertion(assertion.clientDataJSON),
        expected: true
      },
      {
        name: `${algorithm} assertion of another client`,
        actual: () => verifyAssertion(registration.clientDataJSON),
        expected: false
      }
    )
  }

  for (const [algorithm, vectors] of Object.entries(wycheproof.vectors)) {
    for (const { file, tcId, publicKey, message, signature, valid } of vectors) {
      const [start, end] = coseParts[algorithm]!

      checks.push({
        name: `${file} ${tcId}`,
        actual() {
          const key = parseCOSEPublicKey(
            new Uint8Array(
              Buffer.concat([Buffer.from(start, "hex"), decode(publicKey), Buffer.from(end, "hex")])
            )
          )

          if (key.algorithm !== (algorithm as PasskeyAlgorithm)) {
            return key.algorithm
          }

          return verify(
            algorithm === "RS256" ? "sha256" : null,
            decode(message),
            key.publicKey,
            decode(signature)
          )
        },
        expected: valid
      })
    }
  }

  return checks
}
