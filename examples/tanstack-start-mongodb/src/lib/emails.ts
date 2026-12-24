import type { TwoFactorMethod } from "@auth-ts/auth"
import { sendEmail } from "./email"
import { oauthProviderNames } from "./oauth"
import { twoFactorMethodNames } from "./two-factor"

function formatEmailAddressVerificationCode(verificationCode: string): string {
  return verificationCode.slice(0, 4) + "-" + verificationCode.slice(4, 8)
}

function formatEmailCode(code: string): string {
  return code.slice(0, 4) + "-" + code.slice(4, 8)
}

export async function sendSignupEmailAddressVerificationCodeEmail(
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  const subject = "Verify your account email address"

  const body = `Your email address verification code is: ${formatEmailAddressVerificationCode(emailAddressVerificationCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
  emailAddress: string,
  emailAddressVerificationCode: string
): Promise<void> {
  const subject = "Verify your new account email address"

  const body = `Your email address verification code is: ${formatEmailAddressVerificationCode(emailAddressVerificationCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendSigninEmailCode(emailAddress: string, emailCode: string): Promise<void> {
  const subject = "Sign in to your account"

  const body = `Your sign-in code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendSignedInNotificationEmail(emailAddress: string): Promise<void> {
  const subject = "New sign-in to your account"

  const body = `We detected a recent login to your account. If this wasn't you, please secure your account by resetting your password immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendIdentityVerificationEmailCode(
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const subject = "Sign in to your account"

  const body = `Your sign-in code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendEmailAddressUpdatedNotificationEmail(
  emailAddress: string
): Promise<void> {
  const subject = "Your account email address was recently updated"

  const body = `This email address is no longer tied to your account.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasskeyRegisteredNotificationEmail(
  emailAddress: string,
  passkeyName: string
): Promise<void> {
  const subject = "A new passkey was registered to your account"

  const body = `A new passkey "${passkeyName}" was registered to your account. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasskeyDeletedNotificationEmail(
  emailAddress: string,
  passkeyName: string
): Promise<void> {
  const subject = "A passkey was deleted from your account"

  const body = `Your passkey "${passkeyName}" was deleted from your account. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasswordResetEmailCodeEmail(
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const subject = "Reset your account password"

  const body = `Your password reset code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasswordUpdatedEmail(emailAddress: string): Promise<void> {
  const subject = "Your account password was recently updated"

  const body = `Your account password was recently updated. If you did not make this change, please secure your account by resetting your password immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasswordRemovedEmail(emailAddress: string): Promise<void> {
  const subject = "Your account password was recently removed"

  const body = `The password was removed from your account. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendEmailAddressRemovedNotificationEmail(
  emailAddress: string
): Promise<void> {
  const subject = "Your email address was removed from your account"

  const body = `This email address is no longer tied to your account.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendRecoveryCodesGeneratedNotificationEmail(
  emailAddress: string
): Promise<void> {
  const subject = "New recovery codes were generated for your account"

  const body = `New recovery codes were generated for your account, and the old ones no longer work. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendPasskeyOnlyUpdatedNotificationEmail(
  emailAddress: string,
  passkeyOnly: boolean
): Promise<void> {
  const subject = `Passkey-only sign-in was turned ${passkeyOnly ? "on" : "off"} for your account`

  const body = `${
    passkeyOnly
      ? "You can now only sign in to your account with a passkey."
      : "You can now sign in to your account without a passkey again."
  } If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendAccountRecoveredNotificationEmail(emailAddress: string): Promise<void> {
  const subject = "Your account was recovered with a recovery code"

  const body = `A recovery code was used to replace the passkeys of your account, and all devices were signed out. If this wasn't you, please contact us immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendOAuthAccountConnectedNotificationEmail(
  emailAddress: string,
  provider: string,
  label: string
): Promise<void> {
  const providerName = oauthProviderNames[provider]
  const subject = `A ${providerName} account was connected to your account`

  const body = `The ${providerName} account "${label}" was connected to your account. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendOAuthAccountDisconnectedNotificationEmail(
  emailAddress: string,
  provider: string,
  label: string
): Promise<void> {
  const providerName = oauthProviderNames[provider]
  const subject = `A ${providerName} account was disconnected from your account`

  const body = `The ${providerName} account "${label}" was disconnected from your account. If you did not make this change, please secure your account by signing in to your account immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendTwoFactorEmailCode(
  emailAddress: string,
  emailCode: string
): Promise<void> {
  const subject = "Your two-step verification code"

  const body = `Your two-step verification code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, someone may know your password. Please update it.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendTwoFactorRegisteredNotificationEmail(
  emailAddress: string,
  twoFactorMethod: TwoFactorMethod
): Promise<void> {
  const subject = "A two-step verification method was set up for your account"

  const body = `After your password, you can now complete two-step verification with: ${twoFactorMethodNames[twoFactorMethod]}. If you did not make this change, please secure your account by resetting your password immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendTwoFactorDeletedNotificationEmail(
  emailAddress: string,
  twoFactorMethod: TwoFactorMethod,
  twoFactorEnabled: boolean
): Promise<void> {
  const subject = twoFactorEnabled
    ? "A two-step verification method was removed from your account"
    : "Two-step verification was turned off for your account"

  const change = twoFactorEnabled
    ? `You can no longer complete two-step verification with: ${twoFactorMethodNames[twoFactorMethod]}. Two-step verification is still on.`
    : "Your account no longer asks for a code after your password."

  const body = `${change} If you did not make this change, please secure your account by resetting your password immediately.`

  await sendEmail(emailAddress, subject, body)
}

export async function sendRecoveryCodeUsedNotificationEmail(
  emailAddress: string,
  remainingCount: number
): Promise<void> {
  const subject = "A recovery code was used for your account"

  const body = `A recovery code was used instead of a two-step verification code. Unused recovery codes: ${remainingCount}. If this wasn't you, please secure your account by resetting your password immediately.`

  await sendEmail(emailAddress, subject, body)
}
