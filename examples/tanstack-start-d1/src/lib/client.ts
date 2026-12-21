export type ActionResult<T> = { ok: true; values: T } | { ok: false; errorCode: string }

export function setCookie(name: string, value: string): void {
  setCookieWithExpiration(name, value, 86400)
}

export function setAuthSessionTokenCookie(authSessionToken: string): void {
  setCookieWithExpiration("auth_session_token", authSessionToken, 60 * 60 * 24 * 30)
}

export function deleteCookie(name: string): void {
  setCookieWithExpiration(name, "", 0)
}

function setCookieWithExpiration(name: string, value: string, maxAge: number): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `${name}=${value}; Max-Age=${maxAge}; SameSite=Lax; Path=/${secure}`
}

export async function sendActionRequest<T = {}>(
  action: string,
  values: object
): Promise<ActionResult<T>> {
  const response = await fetch("/auth/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, values })
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`Unexpected response status code ${response.status}`)
  }
  const result = (await response.json()) as
    | { ok: true; values: T }
    | { ok: false; errorCode: string }
  if (!result.ok) {
    return { ok: false, errorCode: result.errorCode }
  }
  return { ok: true, values: result.values }
}

export function normalizeVerificationCode(value: string): string {
  return value.replaceAll(" ", "").replaceAll("-", "")
}

export function normalizeEmailCode(value: string): string {
  return normalizeVerificationCode(value).toUpperCase()
}
