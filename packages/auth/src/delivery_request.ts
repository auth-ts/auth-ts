import { isAuthCookieName } from "./cookies"

/**
 * A copy of the request for `sendCode`, without what would be enough to act as the user together with the
 * code. The app may log it, or change it while auth.ts still reads the original.
 */
export function createDeliveryRequest({ url, method, headers, signal }: Request): Request {
  const copiedHeaders = new Headers(headers)
  copiedHeaders.delete("Authorization")
  copiedHeaders.delete("Proxy-Authorization")

  const cookies = (headers.get("Cookie") ?? "")
    .split(";")
    .map((cookie) => cookie.trim())
    // Without a "=", some servers read it as a name and others as a value.
    .filter((cookie) => cookie.includes("=") && !isAuthCookieName(cookie.split("=")[0]!.trim()))

  if (cookies.length > 0) {
    copiedHeaders.set("Cookie", cookies.join("; "))
  } else {
    copiedHeaders.delete("Cookie")
  }

  // Its body is already read, so there is nothing to copy.
  return new Request(url, { method, headers: copiedHeaders, signal })
}
