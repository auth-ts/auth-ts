import type { PhoneCodeDelivery } from "./code_delivery"
import { createDeliveryRequest } from "./delivery_request"
import { getClientIPAddressRateLimitKey, type RateLimiter } from "./ratelimit"
import type { Server } from "./server"

export interface PhoneNumberOptions {
  /**
   * Sends every code that goes to a phone number. `purpose` says what it's for, so each one can have
   * its own words.
   *
   * It also sends the codes of `signinCode` and `password.reset`, unless you only choose
   * `emailAddress` there. It doesn't turn on either of them, or a second step.
   *
   * auth.ts waits for it. If it throws, the action returns `unexpected_error` and the error is logged.
   */
  sendCode: (delivery: PhoneCodeDelivery) => Promise<void>
}

export async function sendSignupPhoneNumberVerificationCode(
  server: Server,
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneNumberVerificationCode,
    purpose: "signup",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
  server: Server,
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneNumberVerificationCode,
    purpose: "phone_number_update",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendIdentityVerificationPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneCode,
    purpose: "identity_verification",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendSigninPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneCode,
    purpose: "signin",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendPasswordResetPhoneCode(
  server: Server,
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await server.phoneMessages.sendCode({
    to: phoneNumber,
    code: phoneCode,
    purpose: "password_reset",
    request: createDeliveryRequest(server.request)
  })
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
