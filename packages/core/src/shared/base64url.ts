const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

// Uint8Array.toBase64 needs Node 25
/** Encodes bytes as padded standard base64. */
export function bytesToBase64(bytes: Uint8Array) {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)

  return btoa(binary)
}

/** Decodes standard base64; `null` if invalid. */
export function base64ToBytes(value: string) {
  try {
    const binary = atob(value)
    return Uint8Array.from(binary, (character) => character.charCodeAt(0))
  } catch {
    return null
  }
}

/** Encodes bytes as unpadded base64url. */
export function bytesToBase64url(bytes: Uint8Array) {
  return bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
}

/** Encodes a UTF-8 string as base64url. */
export function encodeBase64url(text: string) {
  return bytesToBase64url(textEncoder.encode(text))
}

/** Decodes base64url bytes; `null` if invalid. */
export function base64urlToBytes(value: string) {
  return base64ToBytes(value.replace(/-/g, "+").replace(/_/g, "/"))
}

/** Decodes base64url text; `null` if invalid. */
export function decodeBase64url(value: string) {
  const bytes = base64urlToBytes(value)
  return bytes === null ? null : textDecoder.decode(bytes)
}
