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
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
    sendIdentityVerificationEmailCode,
    sendSignedInNotificationEmail,
    sendEmailAddressUpdatedNotificationEmail
  },
  password: {
    sendPasswordResetEmailCodeEmail,
    sendPasswordUpdatedEmail
  },
  passkey: {
    sendPasskeyRegisteredNotificationEmail,
    sendPasskeyDeletedNotificationEmail
  },
  signinCode: {
    sendSigninEmailCode
  },
  setCookie,
  clientIPAddressHeader: "CF-Connecting-IP"
})
