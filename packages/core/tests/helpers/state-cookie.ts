import type { OAuthStatePayload } from "../../src/oauth/state-cookie"
import { encodeStatePayload } from "../../src/oauth/state-cookie"
import { decodeBase64url } from "../../src/shared/base64url"

export function decodeState(value: string) {
  return JSON.parse(decodeBase64url(value) ?? "null") as OAuthStatePayload
}

export function forgeState(payload: OAuthStatePayload) {
  return encodeStatePayload(payload)
}
