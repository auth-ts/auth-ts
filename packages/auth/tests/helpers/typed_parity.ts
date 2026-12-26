import { type Auth, type AuthOptions, createAuth, type OAuthProvider } from "../../src/index"
import { createAuthClient, type TypedAuthClient } from "../../src/client"

// Compiled against the source here. declarations.test.ts also sends every action to these servers, and
// compiles this file against the published package together with what they accepted.
const send = async (): Promise<void> => {}

const emailAddress = {
  sendSignupEmailAddressVerificationCodeEmail: send,
  sendEmailAddressUpdateNewEmailAddressVerificationCodeEmail: send,
  sendIdentityVerificationEmailCode: send
}

const phoneNumber = {
  sendSignupPhoneNumberVerificationCode: send,
  sendPhoneNumberUpdateNewPhoneNumberVerificationCode: send,
  sendIdentityVerificationPhoneCode: send
}

// A variable can have functions that the app has no use for. TypeScript only refuses them in a literal.
const password = { sendPasswordResetEmailCodeEmail: send, sendPasswordResetPhoneCode: send }
const signinCode = { sendSigninEmailCode: send, sendSigninPhoneCode: send }

// Functions in the wrong option do nothing. These types leave them out, so the client can't know of them.
const emailFunctions = { sendPasswordResetEmailCodeEmail: send, sendSigninEmailCode: send }
const textFunctions = { sendPasswordResetPhoneCode: send, sendSigninPhoneCode: send }
const allFunctions = { ...emailFunctions, ...textFunctions }
const resetByEmail: Pick<typeof password, "sendPasswordResetEmailCodeEmail"> = emailFunctions
const resetByText: Pick<typeof password, "sendPasswordResetPhoneCode"> = textFunctions
const signinByEmail: Pick<typeof signinCode, "sendSigninEmailCode"> = emailFunctions
const signinByText: Pick<typeof signinCode, "sendSigninPhoneCode"> = textFunctions
const resetByBoth: typeof password = allFunctions
const signinByBoth: typeof signinCode = allFunctions

const totp = { issuer: "Example", encryptionKey: "a test key with at least 32 characters" }

const createAuths = (database: AuthOptions["database"], acme: OAuthProvider) => {
  const shared = { database, rateLimit: false } as const
  const emailOptions = { ...shared, emailAddress, password, signinCode }

  return {
    email: createAuth(emailOptions),
    phone: createAuth({ ...shared, phoneNumber, password, signinCode }),
    phoneWithUsername: createAuth({
      ...shared,
      username: {},
      emailAddress: undefined,
      phoneNumber,
      password
    }),
    both: createAuth({ ...shared, emailAddress, phoneNumber, password, signinCode }),
    resetByEmailAndSigninByText: createAuth({
      ...shared,
      username: {},
      emailAddress,
      phoneNumber,
      password: { sendPasswordResetEmailCodeEmail: send },
      signinCode: { sendSigninPhoneCode: send }
    }),
    resetByTextAndSigninByEmail: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { sendPasswordResetPhoneCode: send },
      signinCode: { sendSigninEmailCode: send }
    }),
    signinByEmailOnly: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      signinCode: { sendSigninEmailCode: send }
    }),
    misplacedEmailSignin: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: resetByEmail,
      signinCode: signinByText
    }),
    misplacedTextSignin: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: resetByText,
      signinCode: signinByEmail
    }),
    rightAndMisplaced: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: resetByBoth,
      signinCode: signinByBoth
    }),
    passwordOff: createAuth({
      ...emailOptions,
      password: { ...password, enabled: false, twoFactor: { sendTwoFactorEmailCode: send, totp } }
    }),
    signinCodeOff: createAuth({
      ...shared,
      phoneNumber,
      password,
      signinCode: { ...signinCode, enabled: false },
      passkey: { enabled: false, allowPasskeyOnly: true }
    }),
    twoFactor: createAuth({
      ...shared,
      emailAddress,
      password: { ...password, twoFactor: { totp } }
    }),
    twoFactorOff: createAuth({
      ...shared,
      phoneNumber,
      password: { ...password, twoFactor: { enabled: false, sendTwoFactorPhoneCode: send } }
    }),
    oauthOnly: createAuth({ ...shared, oauth: { acme }, passkey: { allowPasskeyOnly: true } }),
    everything: createAuth({
      ...shared,
      username: {},
      emailAddress,
      phoneNumber,
      passkey: { allowPasskeyOnly: true },
      signinCode,
      password: {
        ...password,
        twoFactor: {
          allowRememberDevice: true,
          sendTwoFactorEmailCode: send,
          sendTwoFactorPhoneCode: send,
          totp
        }
      },
      oauth: { acme },
      session: { accountSwitching: true },
      applicationActions: ["export_data"]
    })
  }
}

type Auths = ReturnType<typeof createAuths>

export const createParityAuths: (
  database: AuthOptions["database"],
  acme: OAuthProvider
) => Record<string, Auth> = createAuths

const email = { emailAddress: "a@example.com" }
const phone = { phoneNumber: "+14155550123" }
const username = { username: "ada" }

export const emailOnly = async (): Promise<void> => {
  const client = createAuthClient<Auths["email"]>()
  await client.sendAction("start_password_reset", email)
  await client.sendAction("verify_password_reset_email_code", { emailCode: "a" })
  await client.sendAction("start_email_code_signin", email)
  // @ts-expect-error no phone numbers
  await client.sendAction("start_password_reset", phone)
  // @ts-expect-error no usernames
  await client.sendAction("start_password_reset", username)
  // @ts-expect-error no phone numbers
  await client.sendAction("verify_password_reset_phone_code", { phoneCode: "a" })
  // @ts-expect-error no phone numbers
  await client.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error no phone numbers
  await client.sendAction("cancel_phone_code_signin")
  // @ts-expect-error no phone numbers
  await client.sendAction("verify_phone_code_signin_phone_code", { phoneCode: "a" })
}

export const phoneOnly = async (): Promise<void> => {
  const client = createAuthClient<Auths["phone"]>()
  await client.sendAction("start_password_reset", phone)
  await client.sendAction("verify_password_reset_phone_code", { phoneCode: "a" })
  await client.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error no email addresses
  await client.sendAction("start_password_reset", email)
  // @ts-expect-error no email addresses
  await client.sendAction("verify_password_reset_email_code", { emailCode: "a" })
  // @ts-expect-error no email addresses
  await client.sendAction("start_email_code_signin", email)
  // @ts-expect-error no email addresses
  await client.sendAction("cancel_email_code_signin")
  // @ts-expect-error no email addresses
  await client.sendAction("verify_email_code_signin_email_code", { emailCode: "a" })
}

// What isn't known until the app runs stays available.
export const widened = async (
  options: AuthOptions,
  database: AuthOptions["database"]
): Promise<void> => {
  const flag = Date.now() > 0
  const anything = createAuth(options)

  const contact = createAuth({
    database,
    emailAddress,
    ...(flag && { phoneNumber }),
    password,
    signinCode
  })

  const enabled = createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { ...password, enabled: flag },
    signinCode: { ...signinCode, enabled: flag }
  })

  const widest = createAuthClient<typeof anything>()
  await widest.sendAction("start_password_reset", phone)
  await widest.sendAction("start_phone_code_signin", phone)
  await widest.sendAction("start_email_code_signin", email)

  const maybePhone = createAuthClient<typeof contact>()
  await maybePhone.sendAction("start_password_reset", phone)
  await maybePhone.sendAction("start_phone_code_signin", phone)
  await maybePhone.sendAction("start_email_code_signin", email)

  const maybeOn = createAuthClient<typeof enabled>()
  await maybeOn.sendAction("start_password_reset", phone)
  await maybeOn.sendAction("start_phone_code_signin", phone)
  await maybeOn.sendAction("start_email_code_signin", email)

  const unrestricted = createAuthClient()
  await unrestricted.sendAction("start_password_reset", phone)
  await unrestricted.sendAction("start_phone_code_signin", phone)
  await unrestricted.sendAction("start_email_code_signin", email)
}

// Each setup only has its own actions, even though together they have both identifiers and methods.
export const conditional = async (database: AuthOptions["database"]): Promise<void> => {
  const flag = Date.now() > 0

  const auth = createAuth(
    flag ? { database, emailAddress, signinCode } : { database, phoneNumber, password }
  )

  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_email_code_signin", email)
  await client.sendAction("verify_email_code_signin_email_code", { emailCode: "a" })
  await client.sendAction("start_password_reset", phone)
  await client.sendAction("verify_password_reset_phone_code", { phoneCode: "a" })
  // @ts-expect-error sign-in codes only go to email addresses
  await client.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error sign-in codes only go to email addresses
  await client.sendAction("verify_phone_code_signin_phone_code", { phoneCode: "a" })
  // @ts-expect-error passwords are only reset by text
  await client.sendAction("start_password_reset", email)
  // @ts-expect-error passwords are only reset by text
  await client.sendAction("verify_password_reset_email_code", { emailCode: "a" })
}

// TypeScript 7.1.2 overflowed its stack on these three, where the configuration is a type parameter.
type ActionOf<Name extends keyof Auths> = Parameters<TypedAuthClient<Auths[Name]>["sendAction"]>[0]

export const accept = <T>(
  _client: TypedAuthClient<T>,
  ..._parameters: Parameters<TypedAuthClient<T>["sendAction"]>
): void => {}

type EmailActionOf<T extends Auths["email"]> = Parameters<TypedAuthClient<T>["sendAction"]>[0]

export const parameters = (): void => {
  const client = createAuthClient<Auths["email"]>()
  type Action = Parameters<typeof client.sendAction>[0]
  const action: Action = "start_email_code_signin"
  const same: ActionOf<"email"> = action
  const sameAgain: Action = same
  // @ts-expect-error no phone numbers
  const refused: Action = "start_phone_code_signin"
  // @ts-expect-error no phone numbers
  const refusedToo: ActionOf<"email"> = "start_phone_code_signin"
  const phoneAction: ActionOf<"phone"> = "start_phone_code_signin"
  const emailAction: EmailActionOf<Auths["email"]> = action
  void [sameAgain, refused, refusedToo, phoneAction, emailAction]

  const forward = (...values: Parameters<typeof client.sendAction>) => client.sendAction(...values)
  // @ts-expect-error no phone numbers
  void (() => forward("start_phone_code_signin", phone))
  void accept
}

const createWithPassword = <Password extends typeof password>(
  database: AuthOptions["database"],
  passwords: Password
) => createAuth({ database, emailAddress, password: passwords })

export const generic = async (): Promise<void> => {
  const client = createAuthClient<ReturnType<typeof createWithPassword<typeof password>>>()
  await client.sendAction("start_password_reset", email)
  // @ts-expect-error no phone numbers
  await client.sendAction("start_password_reset", phone)
}
