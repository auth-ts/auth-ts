import { scrypt } from "node:crypto";
import type { Server } from "./server";

export function generateHashingSalt(): Uint8Array {
  const saltBytes = new Uint8Array(32);
  crypto.getRandomValues(saltBytes);
  return saltBytes;
}

export async function hashWithSalt(
  server: Server,
  value: string,
  salt: Uint8Array,
): Promise<Uint8Array> {
  await server.cpuIntensiveSemaphore.acquire();
  try {
    return await new Promise((resolve, reject) => {
      scrypt(value, salt, 32, { N: 4096, r: 8, p: 1 }, (error, derivedKey) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve(new Uint8Array(derivedKey));
      });
    });
  } finally {
    server.cpuIntensiveSemaphore.release();
  }
}
