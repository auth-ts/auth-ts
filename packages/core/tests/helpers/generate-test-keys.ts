import { exportPKCS8, exportSPKI, generateKeyPair } from "jose"
import type { JwtAlgorithm } from "../../src/jwt/import-signing-key"

export interface TestKeyPair {
  privateKeyPem: string
  publicKeyPem: string
}

export async function generateTestKeys(
  algorithm: JwtAlgorithm = "ES256"
): Promise<TestKeyPair> {
  const { privateKey, publicKey } = await generateKeyPair(algorithm, {
    extractable: true
  })

  return {
    privateKeyPem: await exportPKCS8(privateKey),
    publicKeyPem: await exportSPKI(publicKey)
  }
}
