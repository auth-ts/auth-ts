import { emailTypeSignedInNotification, logActionInternalError, logRequestEmail } from "./logging"
import type { Server } from "./server"
import type { User } from "./user"

export interface SigninCodeOptions {
  enabled?: boolean
  sendSigninEmailCode: (emailAddress: string, emailCode: string) => Promise<void>
}

export interface PasswordEmailSenders {
  enabled?: boolean
  sendPasswordResetEmailCodeEmail: (emailAddress: string, emailCode: string) => Promise<void>
  sendPasswordUpdatedEmail?: (emailAddress: string) => Promise<void>
  sendPasswordRemovedEmail?: (emailAddress: string) => Promise<void>
}

export interface PasskeyOptions {
  enabled?: boolean
  /** Lets each user turn off every other way to sign in, and adds recovery codes. */
  allowPasskeyOnly?: boolean
  sendPasskeyRegisteredNotificationEmail?: (
    emailAddress: string,
    passkeyName: string
  ) => Promise<void>
  sendPasskeyDeletedNotificationEmail?: (emailAddress: string, passkeyName: string) => Promise<void>
  sendPasskeyOnlyUpdatedNotificationEmail?: (
    emailAddress: string,
    passkeyOnly: boolean
  ) => Promise<void>
  sendAccountRecoveredNotificationEmail?: (emailAddress: string) => Promise<void>
}

export interface EmailAddressOptions {
  sendSignupEmailAddressVerificationCodeEmail: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  sendSignedInNotificationEmail?: (emailAddress: string) => Promise<void>
  sendEmailAddressUpdatedNotificationEmail?: (emailAddress: string) => Promise<void>
  sendEmailAddressRemovedNotificationEmail?: (emailAddress: string) => Promise<void>
  sendRecoveryCodesGeneratedNotificationEmail?: (emailAddress: string) => Promise<void>
  sendOAuthAccountConnectedNotificationEmail?: (
    emailAddress: string,
    provider: string,
    label: string
  ) => Promise<void>
  sendOAuthAccountDisconnectedNotificationEmail?: (
    emailAddress: string,
    provider: string,
    label: string
  ) => Promise<void>
}

export interface IdentityVerificationEmailOptions {
  sendIdentityVerificationEmailCode: (emailAddress: string, emailCode: string) => Promise<void>
}

export type Emails = EmailAddressOptions &
  IdentityVerificationEmailOptions &
  Omit<SigninCodeOptions & PasswordEmailSenders & PasskeyOptions, "enabled" | "allowPasskeyOnly">

// The option that each function belongs to.
export const emailOptionNames: Record<
  keyof Emails,
  "emailAddress" | "password" | "passkey" | "signinCode"
> = {
  sendSignupEmailAddressVerificationCodeEmail: "emailAddress",
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: "emailAddress",
  sendIdentityVerificationEmailCode: "emailAddress",
  sendSignedInNotificationEmail: "emailAddress",
  sendEmailAddressUpdatedNotificationEmail: "emailAddress",
  sendEmailAddressRemovedNotificationEmail: "emailAddress",
  sendRecoveryCodesGeneratedNotificationEmail: "emailAddress",
  sendOAuthAccountConnectedNotificationEmail: "emailAddress",
  sendOAuthAccountDisconnectedNotificationEmail: "emailAddress",
  sendPasswordResetEmailCodeEmail: "password",
  sendPasswordUpdatedEmail: "password",
  sendPasswordRemovedEmail: "password",
  sendPasskeyRegisteredNotificationEmail: "passkey",
  sendPasskeyDeletedNotificationEmail: "passkey",
  sendPasskeyOnlyUpdatedNotificationEmail: "passkey",
  sendAccountRecoveredNotificationEmail: "passkey",
  sendSigninEmailCode: "signinCode"
}

export async function sendSignupEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  await server.emails.sendSignupEmailAddressVerificationCodeEmail(
    emailAddress,
    emailAddressVerificationCode
  )
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  await server.emails.sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
    emailAddress,
    emailAddressVerificationCode
  )
}

export async function sendSigninEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  await server.emails.sendSigninEmailCode(emailAddress, emailCode)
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
  // Apps that only use passwords can leave the first one out.
  const send =
    server.emails.sendIdentityVerificationEmailCode ??
    server.twoFactorSenders.sendTwoFactorEmailCode

  await send(emailAddress, emailCode)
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
  await server.emails.sendPasswordResetEmailCodeEmail(emailAddress, emailCode)
}

export async function sendPasswordUpdatedEmail(
  server: Server,
  emailAddress: string
): Promise<void> {
  await server.emails.sendPasswordUpdatedEmail?.(emailAddress)
}

export async function sendOAuthAccountConnectedNotificationEmail(
  server: Server,
  emailAddress: string,
  provider: string,
  label: string
): Promise<void> {
  await server.emails.sendOAuthAccountConnectedNotificationEmail?.(emailAddress, provider, label)
}

export async function sendOAuthAccountDisconnectedNotificationEmail(
  server: Server,
  emailAddress: string,
  provider: string,
  label: string
): Promise<void> {
  await server.emails.sendOAuthAccountDisconnectedNotificationEmail?.(emailAddress, provider, label)
}

export async function notifySignedIn(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  user: User
): Promise<void> {
  if (user.emailAddress === null) {
    return
  }

  try {
    await sendSignedInNotificationEmail(server, user.emailAddress)

    if (server.emails.sendSignedInNotificationEmail) {
      logRequestEmail(
        server,
        requestId,
        clientIPAddress,
        user.emailAddress,
        emailTypeSignedInNotification
      )
    }
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to send signed in email: ${String(error)}`
    )
  }
}

export async function sendNotificationEmail(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  emailAddress: string | null,
  emailType: string,
  send: ((emailAddress: string) => Promise<void>) | undefined
): Promise<void> {
  if (emailAddress === null || send === undefined) {
    return
  }

  try {
    await send(emailAddress)
    logRequestEmail(server, requestId, clientIPAddress, emailAddress, emailType)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to send notification email: ${String(error)}`
    )
  }
}
