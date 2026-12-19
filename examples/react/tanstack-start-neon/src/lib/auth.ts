import { waitUntil } from "cloudflare:workers"
import { AuthConfigError, createAuth } from "@auth-ts/core"
import { authDatabase } from "./auth-database"
import { TRUSTED_ORIGINS } from "./trusted-origins"

export const auth = createAuth({
  database: authDatabase,
  waitUntil,
  rateLimit: { storage: "database" },
  // The .env key is RSA
  jwt: { alg: "RS256" },
  email: {
    sendCode: ({ emailAddress, formattedCode, purpose }) => {
      if (process.env.NODE_ENV !== "development") {
        throw new AuthConfigError(
          "No email sender is configured. Replace console.log in sendCode with one."
        )
      }
      const [subject, intro] =
        purpose === "emailChange"
          ? [
              "Verify your new account email address",
              "Your email address verification code is"
            ]
          : purpose === "passwordReset"
            ? ["Reset your account password", "Your password reset code is"]
            : ["Sign in to your account", "Your sign-in code is"]
      console.log(
        `To ${emailAddress}: ${subject}\n${intro}: ${formattedCode}\n\nDo not share this code with anyone. If you didn't request this, you can safely ignore this email.`
      )
    },
    sendEmailChangedNotification: ({ emailAddress }) => {
      if (process.env.NODE_ENV === "development") {
        console.log(
          `Your account email address was recently updated (${emailAddress}): This email address is no longer tied to your account.`
        )
      }
    },
    sendPasswordUpdatedNotification: ({ emailAddress }) => {
      if (process.env.NODE_ENV === "development") {
        console.log(
          `Your account password was recently updated (${emailAddress}): If you did not make this change, please secure your account by resetting your password immediately.`
        )
      }
    },
    sendSignedInNotification: ({ emailAddress, session }) => {
      if (process.env.NODE_ENV === "development") {
        console.log(
          `New sign-in to your account (${emailAddress}): We detected a recent login to your account. If this wasn't you, please secure your account immediately. Session ${session.id}, ${session.userAgent ?? "unknown device"}`
        )
      }
    }
  },
  password: true,
  guest: true,
  multiUser: true,
  openapi: true,
  // Docs playground; CORS lives in start.ts
  trustedOrigins: TRUSTED_ORIGINS,
  // Off until all three are in .env
  ...(process.env.GITHUB_CLIENT_ID &&
  process.env.GITHUB_CLIENT_SECRET &&
  process.env.AUTH_SECRET
    ? {
        secret: process.env.AUTH_SECRET,
        providers: {
          github: {
            clientId: process.env.GITHUB_CLIENT_ID,
            clientSecret: process.env.GITHUB_CLIENT_SECRET
          }
        }
      }
    : {})
})

export type Auth = typeof auth
