import { type Auth, type AuthOptions, createAuth, type OAuthProvider } from "../../src/index"
import { createAuthClient, type TypedAuthClient } from "../../src/client"

// Compiled against the source here. declarations.test.ts also sends every action to these servers, and
// compiles this file against the published package together with what they accepted. It does the same
// for the methods of auth that don't belong to an action.
const send = async (): Promise<void> => {}

const emailAddress = {
  sendCode: send
}

const phoneNumber = {
  sendCode: send
}

// Without a choice, codes can be sent to every contact that has a sendCode.
const password = {}
const signinCode = true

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
  const passwordWithNote = { reset: true, note: "for the app" }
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
      password: { reset: { emailAddress: true } },
      signinCode: { phoneNumber: true }
    }),
    resetByTextAndSigninByEmail: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { reset: { phoneNumber: true } },
      signinCode: { emailAddress: true }
    }),
    signinByEmailOnly: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      signinCode: { emailAddress: true }
    }),
    mixed: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { reset: { emailAddress: true }, twoFactor: { phoneNumber: true } }
    }),
    choicesTurnedOff: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { reset: { emailAddress: true, phoneNumber: false } },
      signinCode: { emailAddress: false, phoneNumber: true }
    }),
    resetOff: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      username: true,
      password: { reset: false }
    }),
    everythingTrue: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      username: true,
      password: true,
      signinCode: true,
      passkey: true
    }),
    everythingFalse: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      username: false,
      password: false,
      signinCode: false,
      passkey: false,
      jwt: false,
      oauth: { acme }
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
      signinCode: flag ? { ...off, emailAddress: true } : { phoneNumber: true }
    }),
    conditionalPassword: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      signinCode,
      password: flag
        ? { ...off, reset: { phoneNumber: true }, twoFactor: { emailAddress: true } }
        : { reset: { emailAddress: true } }
    }),
    conditionalTwoFactor: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: {
        ...password,
        twoFactor: flag ? { ...off, phoneNumber: true } : { emailAddress: true }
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
      password: { ...password, enabled: false, twoFactor: { emailAddress: true, totp } }
    }),
    signinCodeOff: createAuth({
      ...shared,
      phoneNumber,
      password,
      signinCode: { enabled: false },
      passkey: { enabled: false, allowPasskeyOnly: true }
    }),
    twoFactor: createAuth({
      ...shared,
      emailAddress,
      password: { ...password, twoFactor: { totp } }
    }),
    twoFactorWithBoth: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { reset: false, twoFactor: { totp } }
    }),
    identityByEmailOnly: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { twoFactor: { totp, identityVerification: { emailAddress: true } } }
    }),
    identityBySecondStepOnly: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { twoFactor: { phoneNumber: true, identityVerification: false } }
    }),
    identityWithPasskeys: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      passkey: true,
      password: { twoFactor: { totp, identityVerification: false } }
    }),
    dynamicIdentity: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: { twoFactor: { emailAddress: true, identityVerification: flag } }
    }),
    conditionalIdentity: createAuth({
      ...shared,
      emailAddress,
      phoneNumber,
      password: {
        twoFactor: { totp, ...(flag && { identityVerification: { emailAddress: true } }) }
      }
    }),
    maybeTwoFactor: createAuth({
      ...shared,
      emailAddress,
      password: { reset: false, ...(flag && { twoFactor: { totp } }) }
    }),
    twoFactorOff: createAuth({
      ...shared,
      phoneNumber,
      password: { ...password, twoFactor: { enabled: false, phoneNumber: true } }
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
          emailAddress: true,
          phoneNumber: true,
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
    signinCode: flag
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

// The app's own properties leave the configured actions as they are.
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
}

// Senders alone turn nothing on, and an explicit choice is the only thing that's on.
export const choices = async (): Promise<void> => {
  const mixed = createAuthClient<Auths["mixed"]>()
  await mixed.sendAction("start_password_reset", email)

  await mixed.sendAction("issue_two_factor_registration_phone_code", {
    twoFactorRegistrationSessionId: "a"
  })

  // @ts-expect-error passwords are only reset by email
  await mixed.sendAction("start_password_reset", phone)
  // @ts-expect-error no sign-in codes
  await mixed.sendAction("start_email_code_signin", email)
  // @ts-expect-error no sign-in codes
  await mixed.sendAction("start_phone_code_signin", phone)

  // @ts-expect-error the second step only uses texts
  await mixed.sendAction("issue_two_factor_registration_email_code", {
    twoFactorRegistrationSessionId: "a"
  })

  // It only chooses texts as the second step, and not for anything else.
  await mixed.sendAction("issue_identity_verification_email_code", {
    identityVerificationSessionId: "a"
  })

  const byEmail = createAuthClient<Auths["identityByEmailOnly"]>()

  await byEmail.sendAction("issue_identity_verification_email_code", {
    identityVerificationSessionId: "a"
  })

  // @ts-expect-error only email
  await byEmail.sendAction("issue_identity_verification_phone_code", {
    identityVerificationSessionId: "a"
  })

  const turnedOff = createAuthClient<Auths["choicesTurnedOff"]>()
  await turnedOff.sendAction("start_password_reset", email)
  await turnedOff.sendAction("start_phone_code_signin", phone)
  // @ts-expect-error false
  await turnedOff.sendAction("start_password_reset", phone)
  // @ts-expect-error false
  await turnedOff.sendAction("start_email_code_signin", email)

  const resetOff = createAuthClient<Auths["resetOff"]>()
  await resetOff.sendAction("sign_in", { ...username, password: "example" })
  // @ts-expect-error resets are off
  await resetOff.sendAction("start_password_reset", email)
  // @ts-expect-error resets are off
  await resetOff.sendAction("start_password_reset", username)

  const on = createAuthClient<Auths["everythingTrue"]>()
  await on.sendAction("start_password_reset", username)
  await on.sendAction("start_password_reset", phone)
  await on.sendAction("start_email_code_signin", email)
  await on.sendAction("start_phone_code_signin", phone)
  await on.sendAction("start_passkey_signin")

  const allOff = createAuthClient<Auths["everythingFalse"]>()
  // @ts-expect-error passwords are off
  await allOff.sendAction("sign_in", { ...email, password: "example" })
  // @ts-expect-error passwords are off
  await allOff.sendAction("start_password_reset", email)
  // @ts-expect-error sign-in codes are off
  await allOff.sendAction("start_email_code_signin", email)
  // @ts-expect-error passkeys are off
  await allOff.sendAction("start_passkey_signin")
  // @ts-expect-error usernames are off
  await allOff.sendAction("set_username", username)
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
