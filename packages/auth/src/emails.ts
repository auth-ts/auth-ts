import { formatEmailAddressVerificationCode } from "./email_address_verification"
import { formatEmailCode } from "./email_code"
import type { Server } from "./server"

type SendCodeEmail = (emailAddress: string, code: string) => Promise<void>

export interface EmailCodeOptions {
  sendSigninEmailCode?: (emailAddress: string, emailCode: string) => Promise<void>
}

export interface PasswordOptions {
  sendPasswordResetEmailCodeEmail?: (emailAddress: string, emailCode: string) => Promise<void>
  sendPasswordUpdatedEmail?: (emailAddress: string) => Promise<void>
}

export interface PasskeyOptions {
  sendPasskeyRegisteredNotificationEmail?: (
    emailAddress: string,
    passkeyName: string
  ) => Promise<void>
  sendPasskeyDeletedNotificationEmail?: (emailAddress: string, passkeyName: string) => Promise<void>
}

export interface EmailOptions {
  sendSignupEmailAddressVerificationCodeEmail?: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail?: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  sendIdentityVerificationEmailCode?: (emailAddress: string, emailCode: string) => Promise<void>
  sendSignedInNotificationEmail?: (emailAddress: string) => Promise<void>
  sendEmailAddressUpdatedNotificationEmail?: (emailAddress: string) => Promise<void>
}

export type Emails = EmailOptions & EmailCodeOptions & PasswordOptions & PasskeyOptions

const stdoutSendCode: SendCodeEmail = async (emailAddress, code) => {
  console.log(`[Email] To: ${emailAddress}
Code: ${code}
`)
}

export async function sendSignupEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  const send = server.emails.sendSignupEmailAddressVerificationCodeEmail ?? stdoutSendCode
  await send(emailAddress, formatEmailAddressVerificationCode(emailAddressVerificationCode))
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  const send =
    server.emails.sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail ?? stdoutSendCode

  await send(emailAddress, formatEmailAddressVerificationCode(emailAddressVerificationCode))
}

export async function sendSigninEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const send = server.emails.sendSigninEmailCode ?? stdoutSendCode
  await send(emailAddress, formatEmailCode(emailCode))
}

export async function sendSignedInNotificationEmail(
  server: Server,
  emailAddress: string
): Promise<void> {
  await server.emails.sendSignedInNotificationEmail?.(emailAddress)
}

export async function sendIdentityVerificationEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const send = server.emails.sendIdentityVerificationEmailCode ?? stdoutSendCode
  await send(emailAddress, formatEmailCode(emailCode))
}

export async function sendEmailAddressUpdatedNotificationEmail(
  server: Server,
  emailAddress: string
): Promise<void> {
  await server.emails.sendEmailAddressUpdatedNotificationEmail?.(emailAddress)
}

export async function sendPasskeyRegisteredNotificationEmail(
  server: Server,
  emailAddress: string,
  passkeyName: string
): Promise<void> {
  await server.emails.sendPasskeyRegisteredNotificationEmail?.(emailAddress, passkeyName)
}

export async function sendPasskeyDeletedNotificationEmail(
  server: Server,
  emailAddress: string,
  passkeyName: string
): Promise<void> {
  await server.emails.sendPasskeyDeletedNotificationEmail?.(emailAddress, passkeyName)
}

export async function sendPasswordResetEmailCodeEmail(
  server: Server,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const send = server.emails.sendPasswordResetEmailCodeEmail ?? stdoutSendCode
  await send(emailAddress, formatEmailCode(emailCode))
}

export async function sendPasswordUpdatedEmail(
  server: Server,
  emailAddress: string
): Promise<void> {
  await server.emails.sendPasswordUpdatedEmail?.(emailAddress)
}
