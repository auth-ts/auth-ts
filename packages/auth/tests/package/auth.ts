import { type Auth, createAuth } from "@auth-ts/auth"
import { PGlite } from "@electric-sql/pglite"
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite"

export const db: PgliteDatabase = drizzle({ client: new PGlite() })

export const codes: string[] = []

const sendCode = async (_emailAddress: string, code: string) => {
  codes.push(code)
}

export const auth: Auth = createAuth({
  database: { db },
  emailAddress: {
    sendSignupEmailAddressVerificationCodeEmail: sendCode,
    sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: sendCode,
    sendIdentityVerificationEmailCode: sendCode
  },
  password: { sendPasswordResetEmailCodeEmail: sendCode },
  signinCode: { sendSigninEmailCode: sendCode }
})
