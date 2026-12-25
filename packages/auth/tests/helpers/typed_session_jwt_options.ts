import { type AuthDatabase, createAuth, type SessionJWTOptions } from "../../src/index"

// Only compiled, against the source and the published package in declarations.test.ts, each with and
// without exactOptionalPropertyTypes.
declare const database: AuthDatabase
declare const enabled: boolean

const key = "a session jwt secret with 32 characters"

export const accepted: SessionJWTOptions[] = [
  { enabled: false },
  { enabled: false, issuer: "https://example.com" },
  { enabled: false, key },
  { enabled: true, key },
  { enabled, key },
  { enabled, algorithm: "ES256", key: [key, key], expirationTime: "15m", audience: "a" },
  { key }
]

// @ts-expect-error a key is required
export const missing: SessionJWTOptions = {}
// @ts-expect-error a key is required
export const missingEnabled: SessionJWTOptions = { enabled: true }
// @ts-expect-error it can be turned on, so a key is required
export const missingDynamic: SessionJWTOptions = { enabled }
// @ts-expect-error a key can't be undefined
export const undefinedKey: SessionJWTOptions = { key: undefined }
// @ts-expect-error a key is text, also while it's off
export const wrongKey: SessionJWTOptions = { enabled: false, key: 1 }
// @ts-expect-error unknown options remain errors
export const unknown: SessionJWTOptions = { enabled: false, secret: key }

const send = async (): Promise<void> => {}

const app = {
  database,
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: send,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
    sendIdentityVerificationEmailCode: send
  },
  signinCode: { sendSigninEmailCode: send }
}

export const inline = (): void => {
  createAuth({ ...app, jwt: { enabled: false } })
  createAuth({ ...app, jwt: { enabled: false, key } })
  createAuth({ ...app, jwt: { enabled, key } })
  createAuth({ ...app, jwt: { key } })
  // @ts-expect-error a key is required
  createAuth({ ...app, jwt: {} })
  // @ts-expect-error a key is required
  createAuth({ ...app, jwt: { enabled: true } })
  // @ts-expect-error it can be turned on, so a key is required
  createAuth({ ...app, jwt: { enabled } })
}
