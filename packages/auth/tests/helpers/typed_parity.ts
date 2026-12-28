import { type Auth, type AuthOptions, createAuth, type OAuthProvider } from "../../src/index"
import { createAuthClient, type TypedAuthClient } from "../../src/client"

// Compiled against the source here. declarations.test.ts also sends every action to these servers, and
// compiles this file against the published package together with what they accepted. It does the same
// for the methods of auth that don't belong to an action.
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

// Functions in the wrong option do nothing.
const emailFunctions = { sendPasswordResetEmailCodeEmail: send, sendSigninEmailCode: send }
const textFunctions = { sendPasswordResetPhoneCode: send, sendSigninPhoneCode: send }
const allFunctions = { ...emailFunctions, ...textFunctions }
// The type can also leave them out.
const resetByEmail: Pick<typeof password, "sendPasswordResetEmailCodeEmail"> = emailFunctions
const signinByText: Pick<typeof signinCode, "sendSigninPhoneCode"> = textFunctions

const off = { enabled: false } as const
const totp = { issuer: "Example", encryptionKey: "a test key with at least 32 characters" }

const secret = "a session jwt secret with 32 characters"
const setCookie = (): void => {}

const createAuths = (
  database: AuthOptions["database"],
  acme: OAuthProvider,
  flag: boolean,
  privateKey: string
) => {
  const shared = { database, rateLimit: false } as const
  const emailOptions = { ...shared, emailAddress, password, signinCode }
  const passwordWithNote = { ...password, note: "for the app" }
  const optionsWithNote = { ...shared, phoneNumber, password, note: "for the app" }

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
      password: emailFunctions,
      signinCode: textFunctions
    }),
    misplacedWithoutType: createAuth({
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
      password: textFunctions,
      signinCode: emailFunctions
    }),
    rightAndMisplaced: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: allFunctions,
      signinCode: allFunctions
    }),
    ownPropertyInPassword: createAuth({
      ...shared,
      emailAddress,
      password: passwordWithNote,
      applicationActions: ["export_data"]
    }),
    ownPropertyInOptions: createAuth(optionsWithNote),
    conditional: createAuth(
      flag
        ? { ...shared, username: {}, emailAddress, signinCode }
        : { ...shared, phoneNumber, password }
    ),
    conditionalSigninCode: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password,
      signinCode: flag ? { ...off, sendSigninEmailCode: send } : { sendSigninPhoneCode: send }
    }),
    conditionalPassword: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      signinCode,
      password: flag
        ? { ...off, sendPasswordResetPhoneCode: send, twoFactor: { sendTwoFactorEmailCode: send } }
        : { sendPasswordResetEmailCodeEmail: send }
    }),
    conditionalTwoFactor: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: {
        ...password,
        twoFactor: flag
          ? { ...off, sendTwoFactorPhoneCode: send }
          : { sendTwoFactorEmailCode: send }
      }
    }),
    conditionalPasskey: createAuth({
      ...shared,
      emailAddress,
      signinCode,
      // With {}, TypeScript would drop the other branch.
      passkey: flag ? { ...off, allowPasskeyOnly: true } : { allowPasskeyOnly: false }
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
    sessionJWT: createAuth({ ...emailOptions, setCookie, jwt: { key: secret } }),
    sessionJWTWithoutCookie: createAuth({ ...emailOptions, jwt: { key: secret } }),
    sessionJWTOff: createAuth({ ...emailOptions, jwt: { enabled: false, algorithm: "ES256" } }),
    sessionJWTPublicKey: createAuth({
      ...emailOptions,
      setCookie,
      jwt: { algorithm: "ES256", key: privateKey }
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
  acme: OAuthProvider,
  flag: boolean,
  privateKey: string
) => Record<string, Pick<Auth, "handleRequest">> = createAuths

const email = { emailAddress: "a@example.com" }
const phone = { phoneNumber: "+14155550123" }
const username = { username: "ada" }

export const emailOnly = async (): Promise<void> => {
  const client = createAuthClient<Auths["email"]>()
  await client.sendAction("start_password_reset", email)

  await client.sendAction("verify_password_reset_email_code", {
    passwordResetSessionId: "a",
    emailCode: "a"
  })

  await client.sendAction("start_email_code_signin", email)
  // @ts-expect-error no phone numbers
  await client.sendAction("start_password_reset", phone)
  // @ts-expect-error no usernames
  await client.sendAction("start_password_reset", username)

  // @ts-expect-error no phone numbers
  await client.sendAction("verify_password_reset_phone_code", {
    passwordResetSessionId: "a",
    phoneCode: "a"
  })

  // @ts-expect-error no phone numbers
  await client.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error no phone numbers
  await client.sendAction("cancel_phone_code_signin", { phoneCodeSigninSessionId: "a" })

  // @ts-expect-error no phone numbers
  await client.sendAction("verify_phone_code_signin_phone_code", {
    phoneCodeSigninSessionId: "a",
    phoneCode: "a"
  })
}

export const phoneOnly = async (): Promise<void> => {
  const client = createAuthClient<Auths["phone"]>()
  await client.sendAction("start_password_reset", phone)

  await client.sendAction("verify_password_reset_phone_code", {
    passwordResetSessionId: "a",
    phoneCode: "a"
  })

  await client.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error no email addresses
  await client.sendAction("start_password_reset", email)

  // @ts-expect-error no email addresses
  await client.sendAction("verify_password_reset_email_code", {
    passwordResetSessionId: "a",
    emailCode: "a"
  })

  // @ts-expect-error no email addresses
  await client.sendAction("start_email_code_signin", email)
  // @ts-expect-error no email addresses
  await client.sendAction("cancel_email_code_signin", { emailCodeSigninSessionId: "a" })

  // @ts-expect-error no email addresses
  await client.sendAction("verify_email_code_signin_email_code", {
    emailCodeSigninSessionId: "a",
    emailCode: "a"
  })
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

// Only one of the setups runs, so a call that needs parts of both is never accepted.
export const conditional = async (): Promise<void> => {
  const client = createAuthClient<Auths["conditional"]>()
  await client.sendAction("start_signup", email)
  await client.sendAction("start_signup", phone)
  await client.sendAction("start_email_code_signin", email)

  await client.sendAction("verify_email_code_signin_email_code", {
    emailCodeSigninSessionId: "a",
    emailCode: "a"
  })

  await client.sendAction("issue_identity_verification_email_code", {
    identityVerificationSessionId: "a"
  })

  await client.sendAction("set_username", username)
  await client.sendAction("sign_in", { ...phone, password: "example" })
  await client.sendAction("start_password_reset", phone)

  await client.sendAction("verify_password_reset_phone_code", {
    passwordResetSessionId: "a",
    phoneCode: "a"
  })

  // @ts-expect-error sign-in codes only go to email addresses
  await client.sendAction("start_phone_code_signin", phone)

  // @ts-expect-error sign-in codes only go to email addresses
  await client.sendAction("verify_phone_code_signin_phone_code", {
    phoneCodeSigninSessionId: "a",
    phoneCode: "a"
  })

  // @ts-expect-error passwords are only reset by text
  await client.sendAction("start_password_reset", email)

  // @ts-expect-error passwords are only reset by text
  await client.sendAction("verify_password_reset_email_code", {
    passwordResetSessionId: "a",
    emailCode: "a"
  })

  // @ts-expect-error no passwords with email addresses
  await client.sendAction("sign_in", { ...email, password: "example" })
  // @ts-expect-error no passwords with usernames
  await client.sendAction("sign_in", { ...username, password: "example" })
  // @ts-expect-error no passwords with usernames
  await client.sendAction("start_password_reset", username)

  // @ts-expect-error no identity checks with phone numbers
  await client.sendAction("issue_identity_verification_phone_code", {
    identityVerificationSessionId: "a"
  })
}

// The same goes for a condition inside of an option.
export const conditionalMethods = async (): Promise<void> => {
  const signin = createAuthClient<Auths["conditionalSigninCode"]>()
  await signin.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error only set while sign-in codes are off
  await signin.sendAction("start_email_code_signin", email)

  const reset = createAuthClient<Auths["conditionalPassword"]>()
  await reset.sendAction("start_password_reset", email)
  await reset.sendAction("start_two_factor_deletion", { twoFactorMethod: "email_code" })
  // @ts-expect-error only set while passwords are off
  await reset.sendAction("start_password_reset", phone)

  // @ts-expect-error only set while passwords are off
  await reset.sendAction("verify_password_reset_phone_code", {
    passwordResetSessionId: "a",
    phoneCode: "a"
  })

  // @ts-expect-error only set while passwords are off
  await reset.sendAction("start_two_factor_registration")

  // @ts-expect-error only set while passwords are off
  await reset.sendAction("verify_two_factor_verification_email_code", {
    twoFactorVerificationSessionId: "a",
    emailCode: "a"
  })

  const twoFactor = createAuthClient<Auths["conditionalTwoFactor"]>()

  await twoFactor.sendAction("issue_two_factor_registration_email_code", {
    twoFactorRegistrationSessionId: "a"
  })

  await twoFactor.sendAction("issue_two_factor_verification_phone_code", {
    twoFactorVerificationSessionId: "a"
  })

  // @ts-expect-error only set while registrations are off
  await twoFactor.sendAction("issue_two_factor_registration_phone_code", {
    twoFactorRegistrationSessionId: "a"
  })

  const passkey = createAuthClient<Auths["conditionalPasskey"]>()
  await passkey.sendAction("start_passkey_signin")
  // @ts-expect-error only set while passkeys are off
  await passkey.sendAction("start_passkey_only_update", { passkeyOnly: true })
}

// The app's own properties and misplaced functions leave the configured actions as they are.
export const ownProperties = async (): Promise<void> => {
  const nested = createAuthClient<Auths["ownPropertyInPassword"]>()
  await nested.sendAction("start_password_reset", email)
  // @ts-expect-error no passkeys
  await nested.sendAction("start_passkey_signin")

  void (async (auth: Auths["ownPropertyInPassword"]) => {
    await auth.startApplicationAction(new Request("a"), { action: "export_data" })
    // @ts-expect-error not in applicationActions
    await auth.startApplicationAction(new Request("a"), { action: "import_data" })
  })

  const topLevel = createAuthClient<Auths["ownPropertyInOptions"]>()
  await topLevel.sendAction("start_password_reset", phone)
  // @ts-expect-error no passkeys
  await topLevel.sendAction("start_passkey_signin")

  const misplaced = createAuthClient<Auths["misplacedEmailSignin"]>()
  await misplaced.sendAction("start_password_reset", email)
  await misplaced.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error its function is in password
  await misplaced.sendAction("start_email_code_signin", email)
  // @ts-expect-error its function is in signinCode
  await misplaced.sendAction("start_password_reset", phone)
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
