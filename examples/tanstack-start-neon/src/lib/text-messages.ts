import { sendTextMessage } from "./text-message"

export async function sendSignupPhoneNumberVerificationCode(
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo phone number verification code is: ${phoneNumberVerificationCode}. Do not share this code with anyone.`
  )
}

export async function sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo phone number verification code is: ${phoneNumberVerificationCode}. Do not share this code with anyone.`
  )
}

export async function sendIdentityVerificationPhoneCode(
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo sign-in code is: ${phoneCode}. Do not share this code with anyone.`
  )
}

export async function sendSigninPhoneCode(phoneNumber: string, phoneCode: string): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo sign-in code is: ${phoneCode}. Do not share this code with anyone.`
  )
}

export async function sendPasswordResetPhoneCode(
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo password reset code is: ${phoneCode}. Do not share this code with anyone.`
  )
}

export async function sendTwoFactorPhoneCode(
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts demo two-step verification code is: ${phoneCode}. Do not share this code with anyone.`
  )
}
