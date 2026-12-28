import type { EmailCodeDelivery } from "./code_delivery"
import { createDeliveryRequest } from "./delivery_request"
import { emailTypeSignedInNotification, logActionInternalError, logRequestEmail } from "./logging"
import type { ActionServer, Server } from "./server"
import type { User } from "./user"

// Not an interface, because the package doesn't export it, so the declarations of an app can't name it.
export type PasswordNotifications = {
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
   * Sends every code that goes to an email address. `purpose` says what it's for, so each one can
   * have its own text.
   *
   * It also sends the codes of `signinCode` and `password.reset`, unless you only choose
   * `phoneNumber` there. It doesn't turn on either of them, or a second step.
   *
   * auth.ts waits for it. If it throws, the action returns `unexpected_error` and the error is logged.
   */
  sendCode: (delivery: EmailCodeDelivery) => Promise<void>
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

export type Emails = EmailAddressOptions &
  PasswordNotifications &
  Omit<PasskeyOptions, "enabled" | "allowPasskeyOnly">

// The option that each function belongs to.
export const emailOptionNames: Record<keyof Emails, "emailAddress" | "password" | "passkey"> = {
  sendCode: "emailAddress",
  sendSignedInNotificationEmail: "emailAddress",
  sendEmailAddressUpdatedNotificationEmail: "emailAddress",
  sendEmailAddressRemovedNotificationEmail: "emailAddress",
  sendRecoveryCodesGeneratedNotificationEmail: "emailAddress",
  sendOAuthAccountConnectedNotificationEmail: "emailAddress",
  sendOAuthAccountDisconnectedNotificationEmail: "emailAddress",
  sendPasswordUpdatedEmail: "password",
  sendPasswordRemovedEmail: "password",
  sendPasskeyRegisteredNotificationEmail: "passkey",
  sendPasskeyDeletedNotificationEmail: "passkey",
  sendPasskeyOnlyUpdatedNotificationEmail: "passkey",
  sendAccountRecoveredNotificationEmail: "passkey"
}

export async function sendSignupEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  await server.emails.sendCode({
    to: emailAddress,
    code: emailAddressVerificationCode,
    purpose: "signup",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  await server.emails.sendCode({
    to: emailAddress,
    code: emailAddressVerificationCode,
    purpose: "email_address_update",
    request: createDeliveryRequest(server.request)
  })
}

export async function sendSigninEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string
): Promise<void> {
  await server.emails.sendCode({
    to: emailAddress,
    code: emailCode,
    purpose: "signin",
    request: createDeliveryRequest(server.request)
  })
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
  await server.emails.sendCode({
    to: emailAddress,
    code: emailCode,
    purpose: "identity_verification",
    request: createDeliveryRequest(server.request)
  })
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
  await server.emails.sendCode({
    to: emailAddress,
    code: emailCode,
    purpose: "password_reset",
    request: createDeliveryRequest(server.request)
  })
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
  server: ActionServer,
  requestId: string,
  clientIPAddress: string,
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
    logActionInternalError(server, `failed to send signed in email: ${String(error)}`)
  }
}

export async function sendNotificationEmail(
  server: ActionServer,
  requestId: string,
  clientIPAddress: string,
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
    logActionInternalError(server, `failed to send notification email: ${String(error)}`)
  }
}
