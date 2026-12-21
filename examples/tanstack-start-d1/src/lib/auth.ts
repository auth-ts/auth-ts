import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { db } from "./database"
import {
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
  sendEmailAddressUpdatedNotificationEmail,
  sendIdentityVerificationEmailCode,
  sendPasskeyDeletedNotificationEmail,
  sendPasskeyRegisteredNotificationEmail,
  sendPasswordResetEmailCodeEmail,
  sendPasswordUpdatedEmail,
  sendSignedInNotificationEmail,
  sendSigninEmailCode,
  sendSignupEmailAddressVerificationCodeEmail
} from "./emails"

export const auth = createAuth({
  database: { db, plural: true, camelCase: true },
  password: {
    sendPasswordResetEmailCodeEmail,
    sendPasswordUpdatedEmail
  },
  passkey: {
    sendPasskeyRegisteredNotificationEmail,
    sendPasskeyDeletedNotificationEmail
  },
  emailCode: {
    sendSigninEmailCode
  },
  sendSignupEmailAddressVerificationCodeEmail,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
  sendIdentityVerificationEmailCode,
  sendSignedInNotificationEmail,
  sendEmailAddressUpdatedNotificationEmail,
  setCookie,
  clientIPAddressHeader: "CF-Connecting-IP"
})
