import { emailTypeSignedInNotification, logActionInternalError, logRequestEmail } from "./logging"
import type { Server } from "./server"
import type { User } from "./user"

export interface SigninCodeOptions {
  enabled?: boolean
  sendSigninEmailCode: (emailAddress: string, emailCode: string) => Promise<void>
}

// Not an interface, because the package doesn't export it, so the declarations of an app can't name it.
export type PasswordEmailSenders = {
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
  /**
   * Sends the code that proves a new user owns their email address. Called when they enter it on
   * your sign-up page (`start_signup`), and when they ask for another code. They enter the code to
   * continue signing up, before there's an account.
   */
  sendSignupEmailAddressVerificationCodeEmail: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  /**
   * Sends the code that proves a signed-in user owns the email address they want to change to, or
   * add. Called with the new address when they enter it in your account settings
   * (`set_email_address_update_new_email_address`), and when they ask for another code. The address
   * is only saved once they enter the code. Sign-up doesn't use this.
   */
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: (
    emailAddress: string,
    emailAddressVerificationCode: string
  ) => Promise<void>
  /**
   * Tells a user that someone signed in to their account. Called after every sign-in, whichever
   * method they used. Sign-up doesn't call it, and neither does account recovery, which has
   * `passkey.sendAccountRecoveredNotificationEmail`.
   */
  sendSignedInNotificationEmail?: (emailAddress: string) => Promise<void>
  /**
   * Tells a user that their account has a new email address. Called with the old address after they
   * enter the code for the new one. Not called if they had none.
   */
  sendEmailAddressUpdatedNotificationEmail?: (emailAddress: string) => Promise<void>
  /**
   * Tells a user that their email address was removed from their account. Called with that address
   * after they remove it in their account settings.
   */
  sendEmailAddressRemovedNotificationEmail?: (emailAddress: string) => Promise<void>
  /**
   * Tells a user that new recovery codes were made and the old ones stopped working. Called after
   * they make them in their account settings (`confirm_recovery_code_generation`).
   */
  sendRecoveryCodesGeneratedNotificationEmail?: (emailAddress: string) => Promise<void>
  /**
   * Tells a user that they can now also sign in with a provider. Called after they connect it in
   * their account settings, and when signing in with it connects it by email address. `provider` is
   * its key in `oauth`, and `label` is how the user knows that account.
   */
  sendOAuthAccountConnectedNotificationEmail?: (
    emailAddress: string,
    provider: string,
    label: string
  ) => Promise<void>
  /**
   * Tells a user that they can no longer sign in with a connected account. Called after they
   * disconnect it in their account settings. `provider` is its key in `oauth`, and `label` is how
   * the user knows that account.
   */
  sendOAuthAccountDisconnectedNotificationEmail?: (
    emailAddress: string,
    provider: string,
    label: string
  ) => Promise<void>
}

export interface IdentityVerificationEmailOptions {
  /**
   * Sends the code that confirms it's the user before a sensitive change, such as deleting their
   * account or changing their email address. Called when they choose email on your identity
   * verification page (`issue_identity_verification_email_code`). Required with `signinCode`,
   * `passkey` or `oauth`. With only passwords, it's used for two-step verification, and
   * `sendTwoFactorEmailCode` sends this code if you leave it out.
   */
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
