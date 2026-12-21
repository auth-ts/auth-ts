import { constantTimeEqual } from "@oslojs/crypto/subtle";

export function constantTimeCompare(a: Uint8Array, b: Uint8Array): boolean {
  return constantTimeEqual(a, b);
}

export function constantTimeCompareStrings(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  return constantTimeEqual(encoder.encode(a), encoder.encode(b));
}
