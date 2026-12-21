import { encodeBase32LowerCaseNoPadding } from "@oslojs/encoding";

const itemIdAlphabet = "abcdefghijkmnpqrstuvwxyz23456789";

export function generateItemId(): string {
  const idBytes = new Uint8Array(10);
  crypto.getRandomValues(idBytes);
  return encodeBase32(idBytes, itemIdAlphabet);
}

export function generateLongItemId(): string {
  const idBytes = new Uint8Array(20);
  crypto.getRandomValues(idBytes);
  return encodeBase32(idBytes, itemIdAlphabet);
}

export function encodeBase32(bytes: Uint8Array, alphabet: string): string {
  const standard = encodeBase32LowerCaseNoPadding(bytes);
  let result = "";
  for (const char of standard) {
    result += alphabet[standardBase32Alphabet.indexOf(char)];
  }
  return result;
}

const standardBase32Alphabet = "abcdefghijklmnopqrstuvwxyz234567";
