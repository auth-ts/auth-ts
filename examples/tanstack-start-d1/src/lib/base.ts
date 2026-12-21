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

export function normalizeVerificationCode(value: string): string {
  return value.replaceAll(" ", "").replaceAll("-", "")
}

export function normalizeEmailCode(value: string): string {
  return normalizeVerificationCode(value).toUpperCase()
}
