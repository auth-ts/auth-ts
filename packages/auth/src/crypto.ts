import { createHash, timingSafeEqual } from "node:crypto";

export function sha256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(data).digest());
}

export function sha1(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha1").update(data).digest());
}

export function constantTimeCompare(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

export function constantTimeCompareStrings(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  return constantTimeCompare(encoder.encode(a), encoder.encode(b));
}
