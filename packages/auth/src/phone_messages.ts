import { getClientIPAddressRateLimitKey, type RateLimiter } from "./ratelimit"
import type { Server } from "./server"

export interface PhoneNumberOptions {
  sendSignupPhoneNumberVerificationCode: (
    phoneNumber: string,
    phoneNumberVerificationCode: string
  ) => Promise<void>
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: (
    phoneNumber: string,
    phoneNumberVerificationCode: string
  ) => Promise<void>
}

export interface IdentityVerificationPhoneOptions {
  sendIdentityVerificationPhoneCode: (phoneNumber: string, phoneCode: string) => Promise<void>
}

export interface SigninPhoneCodeOptions {
  enabled?: boolean
  sendSigninPhoneCode: (phoneNumber: string, phoneCode: string) => Promise<void>
}

// Not an interface, because the package doesn't export it, so the declarations of an app can't name it.
export type PasswordPhoneSenders = {
  enabled?: boolean
  sendPasswordResetPhoneCode: (phoneNumber: string, phoneCode: string) => Promise<void>
}

export type PhoneMessages = PhoneNumberOptions &
  IdentityVerificationPhoneOptions &
  Omit<SigninPhoneCodeOptions & PasswordPhoneSenders, "enabled">

// The option that each function belongs to.
export const phoneMessageOptionNames: Record<
  keyof PhoneMessages,
  "phoneNumber" | "password" | "signinCode"
> = {
  sendSignupPhoneNumberVerificationCode: "phoneNumber",
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: "phoneNumber",
  sendIdentityVerificationPhoneCode: "phoneNumber",
  sendPasswordResetPhoneCode: "password",
  sendSigninPhoneCode: "signinCode"
}

export async function sendSignupPhoneNumberVerificationCode(
  server: Server,
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await server.phoneMessages.sendSignupPhoneNumberVerificationCode(
    phoneNumber,
    phoneNumberVerificationCode
  )
}

export async function sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
  server: Server,
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await server.phoneMessages.sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
    phoneNumber,
    phoneNumberVerificationCode
  )
}

export async function sendIdentityVerificationPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  // Apps that only use passwords can leave the first one out.
  const send =
    server.phoneMessages.sendIdentityVerificationPhoneCode ??
    server.twoFactorSenders.sendTwoFactorPhoneCode

  await send(phoneNumber, phoneCode)
}

export async function sendSigninPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendSigninPhoneCode(phoneNumber, phoneCode)
}

export async function sendPasswordResetPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendPasswordResetPhoneCode(phoneNumber, phoneCode)
}

// People pay for texts, so there are limits for the number, the user and the IP address.
export async function consumePhoneMessageRateLimit(
  server: Server,
  clientIPAddress: string,
  intervalRateLimit: RateLimiter,
  rateLimit: RateLimiter,
  key: string
): Promise<boolean> {
  const clientIPAddressRateLimit = server.phoneMessageClientIPAddressRateLimit
  const clientIPAddressKey = getClientIPAddressRateLimitKey(clientIPAddress)

  // A blocked IP address can't hold up a number.
  if (clientIPAddress !== "") {
    const allowed = clientIPAddressRateLimit.check
      ? await clientIPAddressRateLimit.check(clientIPAddressKey)
      : await clientIPAddressRateLimit.consume(clientIPAddressKey)

    if (!allowed) {
      return false
    }
  }

  if (!(await intervalRateLimit.consume(key)) || !(await rateLimit.consume(key))) {
    return false
  }

  // A refused text doesn't count for the IP address.
  return (
    clientIPAddress === "" ||
    !clientIPAddressRateLimit.check ||
    (await clientIPAddressRateLimit.consume(clientIPAddressKey))
  )
}
