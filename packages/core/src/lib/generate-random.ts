import { bytesToBase64url } from "../shared/base64url"

/** Random bytes, base64url-encoded. */
export function randomBytesBase64url(byteLength: number) {
  return bytesToBase64url(crypto.getRandomValues(new Uint8Array(byteLength)))
}

/** 160 random bits as 32 symbols. */
export function randomRequestId() {
  let id = ""
  for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
    id += "abcdefghijkmnpqrstuvwxyz23456789"[byte & 31]
  }

  return id
}

/** Alphanumeric omits misread I, O, 0, 1. */
export const CODE_ALPHABETS = {
  alphanumeric: "ABCDEFGHJKLMNPQRSTUVWXYZ23456789",
  numeric: "0123456789"
} as const

/** The alphabet a code is drawn from. */
export type CodeAlphabet = keyof typeof CODE_ALPHABETS

/** Uniform code by rejection sampling, not modulo. */
export function randomCode(alphabet: CodeAlphabet, length: number) {
  const symbols = CODE_ALPHABETS[alphabet]
  const mask = (1 << Math.ceil(Math.log2(symbols.length))) - 1

  let code = ""
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      const index = byte & mask
      if (index < symbols.length && code.length < length) {
        code += symbols[index]
      }
    }
  }

  return code
}
