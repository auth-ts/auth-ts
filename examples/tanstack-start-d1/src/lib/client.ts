export type ActionResult<T> = { ok: true; values: T } | { ok: false; errorCode: string };

let accessToken: string | null = null;

export function setCookie(name: string, value: string): void {
  setCookieWithExpiration(name, value, 86400);
}

export function deleteCookie(name: string): void {
  setCookieWithExpiration(name, "", 0);
}

function setCookieWithExpiration(name: string, value: string, maxAge: number): void {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${value}; Max-Age=${maxAge}; SameSite=Lax; Path=/${secure}`;
}

async function sendRequest<T>(path: string, body?: object): Promise<ActionResult<T>> {
  const response = await fetch(path, {
    method: "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok && response.status !== 401) {
    await response.body?.cancel();
    throw new Error(`Unexpected response status code ${response.status}`);
  }
  const result = (await response.json()) as { ok: boolean; values?: T; errorCode?: string };
  if (!result.ok) {
    return { ok: false, errorCode: result.errorCode! };
  }
  return { ok: true, values: result.values! };
}

export async function sendActionRequest<T = {}>(
  action: string,
  values: object,
): Promise<ActionResult<T>> {
  const result = await sendRequest<T & { accessToken?: string }>("/action", { action, values });
  if (result.ok && result.values.accessToken !== undefined) {
    accessToken = result.values.accessToken;
  }
  return result;
}

async function refreshAccessToken(): Promise<boolean> {
  const result = await sendRequest<{ accessToken: string }>("/token");
  accessToken = result.ok ? result.values.accessToken : null;
  return result.ok;
}

export async function sendAuthActionRequest<T = {}>(
  action: string,
  values: object,
): Promise<ActionResult<T>> {
  if (accessToken === null && !(await refreshAccessToken())) {
    return { ok: false, errorCode: "invalid_auth_session_token" };
  }
  const result = await sendActionRequest<T>(action, { ...values, accessToken });
  if (result.ok || result.errorCode !== "invalid_auth_session_token") {
    return result;
  }
  if (!(await refreshAccessToken())) {
    return result;
  }
  return await sendActionRequest<T>(action, { ...values, accessToken });
}

export function clearAccessToken(): void {
  accessToken = null;
}

export function normalizeVerificationCode(value: string): string {
  return value.replaceAll(" ", "").replaceAll("-", "");
}

export function normalizeEmailCode(value: string): string {
  return normalizeVerificationCode(value).toUpperCase();
}
