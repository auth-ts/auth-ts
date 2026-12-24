const developmentKey = import.meta.env.DEV ? "this key is only for local development" : undefined

// Encrypts the keys of authenticator apps. Create one with: openssl rand -base64 32
export const totpEncryptionKey: string = (process.env.TOTP_ENCRYPTION_KEY || developmentKey)!
