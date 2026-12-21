import { sha256 } from "./crypto";
import { decodeBase64, encodeBase64 } from "@oslojs/encoding";

export function generateSessionSecret(): Uint8Array {
  const secret = new Uint8Array(32);
  crypto.getRandomValues(secret);
  return secret;
}

export function hashSessionSecret(secret: Uint8Array): Uint8Array {
  return sha256(secret);
}

export function createSessionToken(sessionId: string, sessionSecret: Uint8Array): string {
  return sessionId + "." + encodeBase64(sessionSecret);
}

export function parseSessionToken(sessionToken: string): [string, Uint8Array] {
  const sessionTokenParts = sessionToken.split(".");
  if (sessionTokenParts.length !== 2) {
    throw new Error("invalid part count");
  }
  const sessionId = sessionTokenParts[0]!;
  const encodedSessionSecret = sessionTokenParts[1]!;
  let sessionSecret: Uint8Array;
  try {
    sessionSecret = decodeBase64(encodedSessionSecret);
  } catch (error) {
    throw new Error(`failed to decode secret: ${String(error)}`);
  }
  return [sessionId, sessionSecret];
}

export function createBlankSessionTokenCookie(cookieName: string, secure: boolean): string {
  let cookie = `${cookieName}=; Max-Age=0; Path=/; SameSite=Lax`;
  if (secure) {
    cookie += "; Secure";
  }
  return cookie;
}

export function getCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (cookieHeader === null) {
    return null;
  }
  for (const item of cookieHeader.split(";")) {
    const separatorIndex = item.indexOf("=");
    if (separatorIndex < 0) {
      continue;
    }
    if (item.slice(0, separatorIndex).trim() === name) {
      return item.slice(separatorIndex + 1).trim();
    }
  }
  return null;
}
