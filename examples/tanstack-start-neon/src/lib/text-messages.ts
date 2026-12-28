import type { PhoneCodeDelivery, PhoneCodePurpose } from "@auth-ts/auth"
import { sendTextMessage } from "./text-message"

// What each code is for. TypeScript refuses this if a purpose is missing.
const codeLabels: Record<PhoneCodePurpose, string> = {
  signup: "phone number verification code",
  signin: "sign-in code",
  phone_number_update: "phone number verification code",
  identity_verification: "code to confirm it's you",
  password_reset: "password reset code",
  two_factor: "two-step verification code"
}

export async function sendPhoneCode({ to, code, purpose }: PhoneCodeDelivery): Promise<void> {
  await sendTextMessage(
    to,
    `Your auth.ts demo ${codeLabels[purpose]} is: ${code}. Do not share this code with anyone.`
  )
}
