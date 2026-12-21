import { expect, test } from "vitest"
import { createAuth, type AuthDatabase } from "../src/index"
import { createAuthClient } from "../src/client"

test("a typed client suggests only configured actions", () => {
  const check = async (database: AuthDatabase) => {
    const send = async () => {}

    const phoneNumber = {
      sendSignupPhoneNumberVerificationCode: send,
      sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
      sendIdentityVerificationPhoneCode: send
    }

    // @ts-expect-error unknown configuration options remain errors
    createAuth({ database, phoneNumber, signinCode: { sendSigninPhoneCode: send }, passkeys: {} })

    const appOptions = {
      database,
      phoneNumber,
      signinCode: { sendSigninPhoneCode: send },
      appName: "Test"
    }

    createAuth(appOptions)

    const auth = createAuth({
      database,
      phoneNumber,
      signinCode: { sendSigninPhoneCode: send },
      passkey: { enabled: false }
    })

    const client = createAuthClient<typeof auth>()
    await client.sendAction("start_phone_code_signin", { phoneNumber: "+14155550123" })
    await client.sendAction("sign_out")
    // @ts-expect-error no email channel
    await client.sendAction("start_email_code_signin", { emailAddress: "hi@example.com" })
    // @ts-expect-error no password method
    await client.sendAction("start_password_reset", { phoneNumber: "+14155550123" })
    // @ts-expect-error passkeys are disabled
    await client.sendAction("start_passkey_signin")

    // @ts-expect-error no OAuth provider
    await client.sendAction("start_oauth_signin", {
      provider: "google",
      redirectURL: "/",
      errorURL: "/"
    })

    const mixed = createAuth({
      database,
      phoneNumber,
      emailAddress: {
        sendSignupEmailAddressVerificationCodeEmail: send,
        sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
        sendIdentityVerificationEmailCode: send
      },
      signinCode: { sendSigninEmailCode: send },
      password: { sendPasswordResetPhoneCode: send }
    })

    const m = createAuthClient<typeof mixed>()
    await m.sendAction("start_email_code_signin", { emailAddress: "hi@example.com" })
    await m.sendAction("verify_password_reset_phone_code", { phoneCode: "123456" })
    // @ts-expect-error reset by text only
    await m.sendAction("verify_password_reset_email_code", { emailCode: "123456" })
    // @ts-expect-error sign-in by email only
    await m.sendAction("start_phone_code_signin", { phoneNumber: "+14155550123" })
  }

  expect(check).toBeTypeOf("function")
})
