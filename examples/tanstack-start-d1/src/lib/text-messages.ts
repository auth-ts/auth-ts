import { sendTextMessage } from "./text-message"

export async function sendSignupPhoneNumberVerificationCode(
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts example phone number verification code is: ${phoneNumberVerificationCode}. Do not share this code with anyone.`
  )
}

export async function sendPhoneNumberUpdateNewPhoneNumberVerificationCode(
  phoneNumber: string,
  phoneNumberVerificationCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts example phone number verification code is: ${phoneNumberVerificationCode}. Do not share this code with anyone.`
  )
}

export async function sendIdentityVerificationPhoneCode(
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts example sign-in code is: ${phoneCode}. Do not share this code with anyone.`
  )
}

export async function sendSigninPhoneCode(phoneNumber: string, phoneCode: string): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts example sign-in code is: ${phoneCode}. Do not share this code with anyone.`
  )
}

export async function sendPasswordResetPhoneCode(
  phoneNumber: string,
  phoneCode: string
): Promise<void> {
  await sendTextMessage(
    phoneNumber,
    `Your auth.ts example password reset code is: ${phoneCode}. Do not share this code with anyone.`
  )
}
