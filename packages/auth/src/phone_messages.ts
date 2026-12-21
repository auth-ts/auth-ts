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

export interface PasswordPhoneOptions {
  enabled?: boolean
  sendPasswordResetPhoneCode: (phoneNumber: string, phoneCode: string) => Promise<void>
}

export type PhoneMessages = PhoneNumberOptions &
  IdentityVerificationPhoneOptions &
  SigninPhoneCodeOptions &
  PasswordPhoneOptions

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
  await server.phoneMessages.sendIdentityVerificationPhoneCode(phoneNumber, phoneCode)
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
