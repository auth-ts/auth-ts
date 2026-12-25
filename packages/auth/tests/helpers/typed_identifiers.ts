import { type AuthDatabase, type AuthOptions, createAuth } from "../../src/index"
import {
  type ActionInputParameter,
  type ActionName,
  type AuthClient,
  createAuthClient
} from "../../src/client"

// Only compiled, against the source here and the published package in declarations.test.ts.
declare const database: AuthDatabase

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

const email = { emailAddress: "a@example.com" }
const phone = { phoneNumber: "+14155550123" }
const username = { username: "ada" }
const password = "example"

export const emailOnly = async (): Promise<void> => {
  const auth = createAuth({
    database,
    emailAddress,
    password: { sendPasswordResetEmailCodeEmail: send }
  })

  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_signup", email)
  await client.sendAction("sign_in", { ...email, password })
  await client.sendAction("start_password_reset", email)
  // @ts-expect-error no phone numbers
  await client.sendAction("start_signup", phone)
  // @ts-expect-error no phone numbers
  await client.sendAction("sign_in", { ...phone, password })
  // @ts-expect-error no usernames
  await client.sendAction("sign_in", { ...username, password })
  // @ts-expect-error no phone numbers
  await client.sendAction("start_password_reset", phone)
  // @ts-expect-error no usernames
  await client.sendAction("start_password_reset", username)
}

export const phoneOnly = async (): Promise<void> => {
  const auth = createAuth({
    database,
    phoneNumber,
    username: {},
    password: { sendPasswordResetPhoneCode: send }
  })

  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_signup", phone)
  await client.sendAction("sign_in", { ...phone, password })
  await client.sendAction("sign_in", { ...username, password })
  await client.sendAction("start_password_reset", phone)
  await client.sendAction("start_password_reset", username)
  // @ts-expect-error no email addresses
  await client.sendAction("start_signup", email)
  // @ts-expect-error a username is chosen after sign-up
  await client.sendAction("start_signup", username)
  // @ts-expect-error no email addresses
  await client.sendAction("sign_in", { ...email, password })
  // @ts-expect-error no email addresses
  await client.sendAction("start_password_reset", email)
}

export const resetByEmailOnly = async (): Promise<void> => {
  const auth = createAuth({
    database,
    emailAddress,
    phoneNumber,
    username: {},
    password: { sendPasswordResetEmailCodeEmail: send }
  })

  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_signup", email)
  await client.sendAction("start_signup", phone)
  await client.sendAction("sign_in", { ...email, password })
  await client.sendAction("sign_in", { ...phone, password })
  await client.sendAction("sign_in", { ...username, password })
  await client.sendAction("start_password_reset", email)
  await client.sendAction("start_password_reset", username)
  // @ts-expect-error reset by email only
  await client.sendAction("start_password_reset", phone)
  // @ts-expect-error one identifier
  await client.sendAction("sign_in", { ...email, ...phone, password })
}

export const resetByTextOnly = async (): Promise<void> => {
  const auth = createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: { sendPasswordResetPhoneCode: send }
  })

  const client = createAuthClient<typeof auth>()
  await client.sendAction("sign_in", { ...email, password })
  await client.sendAction("start_password_reset", phone)
  // @ts-expect-error reset by text only
  await client.sendAction("start_password_reset", email)
}

export const signinCodeByEmailOnly = async (): Promise<void> => {
  const options = { database, emailAddress, phoneNumber, signinCode: { sendSigninEmailCode: send } }
  const auth = createAuth(options)
  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_signup", email)
  // @ts-expect-error they couldn't sign in again
  await client.sendAction("start_signup", phone)

  const withPasskeys = createAuth({ ...options, passkey: {} })
  await createAuthClient<typeof withPasskeys>().sendAction("start_signup", phone)

  const withPasswords = createAuth({
    ...options,
    password: { sendPasswordResetEmailCodeEmail: send }
  })

  await createAuthClient<typeof withPasswords>().sendAction("start_signup", phone)

  const withPasswordsOff = createAuth({
    ...options,
    password: { enabled: false, sendPasswordResetEmailCodeEmail: send }
  })

  // @ts-expect-error passwords are turned off
  await createAuthClient<typeof withPasswordsOff>().sendAction("start_signup", phone)
}

export const widened = async (options: AuthOptions): Promise<void> => {
  const auth = createAuth(options)
  const client = createAuthClient<typeof auth>()
  const untyped = createAuthClient()

  for (const identifier of [email, phone]) {
    await client.sendAction("start_signup", identifier)
    await untyped.sendAction("start_signup", identifier)
  }

  for (const identifier of [email, phone, username]) {
    await client.sendAction("sign_in", { ...identifier, password })
    await client.sendAction("start_password_reset", identifier)
    await untyped.sendAction("sign_in", { ...identifier, password })
    await untyped.sendAction("start_password_reset", identifier)
  }

  const maybe = createAuth({
    database,
    emailAddress,
    phoneNumber,
    password: {
      sendPasswordResetEmailCodeEmail: send,
      sendPasswordResetPhoneCode: Date.now() > 0 ? send : undefined
    }
  })

  await createAuthClient<typeof maybe>().sendAction("start_password_reset", phone)
}

export const wrapper = async <Options extends AuthOptions>(options: Options): Promise<void> => {
  const auth = createAuth(options)
  const client = createAuthClient<typeof auth>()
  await client.sendAction("start_password_reset", phone)
  await client.sendAction("start_phone_code_signin", phone)
  await client.sendAction("start_email_code_signin", email)
}

export async function sendAnyAction<A extends ActionName>(
  action: A,
  ...values: ActionInputParameter<A>
): Promise<boolean> {
  const client = createAuthClient()
  const plain: AuthClient = client
  const { ok } = await client.sendAction(action, ...values)
  return ok && (await plain.sendAction(action, ...values)).ok
}
