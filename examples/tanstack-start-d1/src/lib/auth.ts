import { createAuth } from "@auth-ts/auth"
import { setCookie } from "@tanstack/react-start/server"
import { canSendCodes } from "./codes"
import { db } from "./database"
import {
  sendAccountRecoveredNotificationEmail,
  sendEmailAddressRemovedNotificationEmail,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
  sendEmailAddressUpdatedNotificationEmail,
  sendIdentityVerificationEmailCode,
  sendOAuthAccountConnectedNotificationEmail,
  sendOAuthAccountDisconnectedNotificationEmail,
  sendPasskeyDeletedNotificationEmail,
  sendPasskeyOnlyUpdatedNotificationEmail,
  sendPasskeyRegisteredNotificationEmail,
  sendPasswordRemovedEmail,
  sendPasswordResetEmailCodeEmail,
  sendPasswordUpdatedEmail,
  sendRecoveryCodeUsedNotificationEmail,
  sendRecoveryCodesGeneratedNotificationEmail,
  sendSignedInNotificationEmail,
  sendSigninEmailCode,
  sendSignupEmailAddressVerificationCodeEmail,
  sendTwoFactorDeletedNotificationEmail,
  sendTwoFactorEmailCode,
  sendTwoFactorRegisteredNotificationEmail
} from "./emails"
import {
  sendIdentityVerificationPhoneCode,
  sendPasswordResetPhoneCode,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode,
  sendSigninPhoneCode,
  sendSignupPhoneNumberVerificationCode,
  sendTwoFactorPhoneCode
} from "./text-messages"
import { totpEncryptionKey } from "./totp"

export const auth = createAuth({
  database: { db, plural: true, camelCase: true },
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail,
    sendIdentityVerificationEmailCode,
    sendSignedInNotificationEmail,
    sendEmailAddressUpdatedNotificationEmail,
    sendEmailAddressRemovedNotificationEmail,
    sendRecoveryCodesGeneratedNotificationEmail,
    sendOAuthAccountConnectedNotificationEmail,
    sendOAuthAccountDisconnectedNotificationEmail
  },
  phoneNumber: {
    sendSignupPhoneNumberVerificationCode,
    sendPhoneNumberUpdateNewPhoneNumberVerificationCode,
    sendIdentityVerificationPhoneCode
  },
  username: {},
  password: {
    enabled: canSendCodes,
    sendPasswordResetEmailCodeEmail,
    sendPasswordResetPhoneCode,
    sendPasswordUpdatedEmail,
    sendPasswordRemovedEmail,
    twoFactor: {
      allowRememberDevice: true,
      sendTwoFactorEmailCode,
      sendTwoFactorPhoneCode,
      totp: { issuer: "auth.ts demo", encryptionKey: totpEncryptionKey },
      sendTwoFactorRegisteredNotificationEmail,
      sendTwoFactorDeletedNotificationEmail,
      sendRecoveryCodeUsedNotificationEmail
    }
  },
  passkey: {
    allowPasskeyOnly: true,
    sendPasskeyRegisteredNotificationEmail,
    sendPasskeyDeletedNotificationEmail,
    sendPasskeyOnlyUpdatedNotificationEmail,
    sendAccountRecoveredNotificationEmail
  },
  signinCode: {
    enabled: canSendCodes,
    sendSigninEmailCode,
    sendSigninPhoneCode
  },
  oauth: {
    google: {
      enabled: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      authorizationURL: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenURL: "https://oauth2.googleapis.com/token",
      scopes: ["openid", "email", "profile"],
      async getUser(accessToken) {
        const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
          redirect: "manual",
          signal: AbortSignal.timeout(10_000)
        })

        if (!response.ok) {
          throw new Error(`Google returned status code ${response.status}`)
        }

        const user = (await response.json()) as {
          sub: string
          email?: string
          email_verified?: boolean
          hd?: string
          name?: string
          picture?: string
        }

        return {
          id: user.sub,
          label: user.email ?? user.sub,
          emailAddress: user.email ?? null,
          emailAddressVerified:
            user.email_verified === true &&
            (user.email?.endsWith("@gmail.com") === true || Boolean(user.hd)),
          name: user.name ?? null,
          picture: user.picture ?? null
        }
      }
    },
    github: {
      enabled: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
      clientId: process.env.GITHUB_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
      authorizationURL: "https://github.com/login/oauth/authorize",
      tokenURL: "https://github.com/login/oauth/access_token",
      scopes: ["user:email"],
      async getUser(accessToken) {
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "auth-ts-example"
        }

        const [userResponse, emailsResponse] = await Promise.all([
          fetch("https://api.github.com/user", {
            headers,
            redirect: "manual",
            signal: AbortSignal.timeout(10_000)
          }),
          fetch("https://api.github.com/user/emails", {
            headers,
            redirect: "manual",
            signal: AbortSignal.timeout(10_000)
          })
        ])

        if (!userResponse.ok || !emailsResponse.ok) {
          throw new Error(
            `GitHub returned status codes ${userResponse.status} and ${emailsResponse.status}`
          )
        }

        const user = (await userResponse.json()) as {
          id: number
          login: string
          name: string | null
          avatar_url: string
        }

        const emails = (await emailsResponse.json()) as {
          email: string
          primary: boolean
          verified: boolean
        }[]

        if (typeof user.id !== "number") {
          throw new Error("GitHub returned no user ID")
        }

        const primaryEmail = emails.find((email) => email.primary)

        return {
          id: String(user.id),
          label: user.login,
          emailAddress: primaryEmail?.email ?? null,
          emailAddressVerified: primaryEmail?.verified === true,
          name: user.name,
          picture: user.avatar_url
        }
      }
    }
  },
  session: { accountSwitching: true },
  applicationActions: ["export_data"],
  setCookie,
  clientIPAddressHeader: "CF-Connecting-IP",
  clientIPCountryHeader: "CF-IPCountry"
})
