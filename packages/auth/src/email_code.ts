import { encodeBase32 } from "./random";

export function generateEmailCode(): string {
  const emailCodeBytes = new Uint8Array(5);
  crypto.getRandomValues(emailCodeBytes);
  return encodeBase32(emailCodeBytes, "ABCDEFGHJKLMNPQRSTUVWXYZ23456789");
}

export function formatEmailCode(code: string): string {
  return code.slice(0, 4) + "-" + code.slice(4, 8);
}
