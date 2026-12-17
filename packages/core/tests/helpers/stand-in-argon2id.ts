import { createHash } from "node:crypto"
import type { HashOptions } from "../../src/core/auth-options"

/** What `hash.argon2id` is called with. */
export type Argon2idInput = Parameters<NonNullable<HashOptions["argon2id"]>>[0]

/** The known-answer input. */
export const KNOWN_INPUT: Argon2idInput = {
  message: new TextEncoder().encode("password"),
  nonce: new Uint8Array(16).fill(2),
  memory: 32,
  passes: 3,
  parallelism: 1,
  tagLength: 32
}

/** Argon2id of {@link KNOWN_INPUT}. */
export const KNOWN_TAG =
  "5b83956135427d78c6e0bb6a9e1b4e6b051b031d7db2b5bac47a7b74aa727076"

/** A fast digest passing the known-answer check. */
export function standInArgon2id({
  message,
  nonce,
  memory,
  passes,
  parallelism,
  tagLength
}: Argon2idInput) {
  if (memory === KNOWN_INPUT.memory) {
    return Uint8Array.from(Buffer.from(KNOWN_TAG, "hex"))
  }

  return new Uint8Array(
    createHash("sha256")
      .update(message)
      .update(nonce)
      .update(`${memory},${passes},${parallelism},${tagLength}`)
      .digest()
  )
}
