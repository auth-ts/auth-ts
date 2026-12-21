import { scrypt } from "node:crypto";

export function generateHashingSalt(): Uint8Array {
  const saltBytes = new Uint8Array(32);
  crypto.getRandomValues(saltBytes);
  return saltBytes;
}

export function hashWithSalt(value: string, salt: Uint8Array): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    scrypt(value, salt, 32, { N: 4096, r: 8, p: 1 }, (error, derivedKey) => {
      if (error !== null) {
        reject(error);
        return;
      }
      resolve(new Uint8Array(derivedKey));
    });
  });
}
