// Platform modules a web app cannot install.
declare module "~/lib/auth" {
  export const auth: import("@auth-ts/core").Auth
}
declare module "@/lib/auth" {
  export const auth: import("@auth-ts/core").Auth
}
declare module "expo-secure-store" {
  export function getItemAsync(key: string): Promise<string | null>
  export function setItemAsync(key: string, value: string): Promise<void>
  export function deleteItemAsync(key: string): Promise<void>
}
declare module "@solidjs/start/server" {
  export interface APIEvent {
    request: Request
  }
}
declare module "cloudflare:workers" {
  export function waitUntil(promise: Promise<unknown>): void
}
declare module "@noble/hashes/argon2.js" {
  export function argon2idAsync(
    password: Uint8Array,
    salt: Uint8Array,
    opts: { m: number; t: number; p: number; dkLen: number }
  ): Promise<Uint8Array>
}
declare module "@phi-ag/argon2" {
  export enum Argon2Type {
    Argon2d = 0,
    Argon2i = 1,
    Argon2id = 2
  }
  export default class Argon2 {
    constructor(instance: WebAssembly.Instance)
    hash(
      password: string,
      options: {
        salt: Uint8Array
        hashLength: number
        timeCost: number
        memoryCost: number
        parallelism: number
        type: Argon2Type
      }
    ): { encoded: string; hash: Uint8Array }
  }
}
