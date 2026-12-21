import { formatEmailAddressVerificationCode } from "./email_address_verification";
import { formatEmailCode } from "./email_code";
import type { Server } from "./server";

export async function sendSignupEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string,
): Promise<void> {
  const subject = "Verify your account email address";
  const body = `Your email address verification code is: ${formatEmailAddressVerificationCode(emailAddressVerificationCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail(
  server: Server,
  emailAddress: string,
  emailAddressVerificationCode: string,
): Promise<void> {
  const subject = "Verify your new account email address";
  const body = `Your email address verification code is: ${formatEmailAddressVerificationCode(emailAddressVerificationCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendSigninEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string,
): Promise<void> {
  const subject = "Sign in to your account";
  const body = `Your sign-in code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendSignedInNotificationEmail(
  server: Server,
  emailAddress: string,
): Promise<void> {
  const subject = "New sign-in to your account";
  const body = `We detected a recent login to your account. If this wasn't you, please secure your account by resetting your password immediately.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendIdentityVerificationEmailCode(
  server: Server,
  emailAddress: string,
  emailCode: string,
): Promise<void> {
  const subject = "Sign in to your account";
  const body = `Your sign-in code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendEmailAddressUpdatedNotificationEmail(
  server: Server,
  emailAddress: string,
): Promise<void> {
  const subject = "Your account email address was recently updated";
  const body = `This email address is no longer tied to your account.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendPasskeyRegisteredNotificationEmail(
  server: Server,
  emailAddress: string,
  passkeyName: string,
): Promise<void> {
  const subject = "A new passkey was registered to your account";
  const body = `A new passkey "${passkeyName}" was registered to your account. If you did not make this change, please secure your account by signing in to your account immediately.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendPasskeyDeletedNotificationEmail(
  server: Server,
  emailAddress: string,
  passkeyName: string,
): Promise<void> {
  const subject = "A passkey was deleted from your account";
  const body = `Your passkey "${passkeyName}" was deleted from your account. If you did not make this change, please secure your account by signing in to your account immediately.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendPasswordResetEmailCodeEmail(
  server: Server,
  emailAddress: string,
  emailCode: string,
): Promise<void> {
  const subject = "Reset your account password";
  const body = `Your password reset code is: ${formatEmailCode(emailCode)}

Do not share this code with anyone. If you didn't request this, you can safely ignore this email.`;
  await server.sendEmail(emailAddress, subject, body);
}

export async function sendPasswordUpdatedEmail(
  server: Server,
  emailAddress: string,
): Promise<void> {
  const subject = "Your account password was recently updated";
  const body = `Your account password was recently updated. If you did not make this change, please secure your account by resetting your password immediately.`;
  await server.sendEmail(emailAddress, subject, body);
}
