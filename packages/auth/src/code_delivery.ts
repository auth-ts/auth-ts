/** Why a code is sent by email, to choose its text. */
export type EmailCodePurpose =
  | "signup"
  | "signin"
  | "email_address_update"
  | "identity_verification"
  | "password_reset"
  | "two_factor"

/** Why a code is sent by text, to choose its words. */
export type PhoneCodePurpose =
  | "signup"
  | "signin"
  | "phone_number_update"
  | "identity_verification"
  | "password_reset"
  | "two_factor"

interface CodeDelivery {
  /** The code to show. */
  code: string
  /** The request that asked for this code, such as to read the user's language. Its body is already read. */
  request: Request
}

/** What `emailAddress.sendCode` receives. */
export interface EmailCodeDelivery extends CodeDelivery {
  /** The email address to send the code to. */
  to: string
  /**
   * - `signup`: proves a new user owns their email address, before there's an account.
   * - `signin`: signs in with `signinCode.emailAddress`.
   * - `email_address_update`: proves a signed-in user owns the address they want to change to, or add.
   * - `identity_verification`: confirms it's the user before a sensitive change.
   * - `password_reset`: resets a password with `password.reset.emailAddress`.
   * - `two_factor`: the second step of a password sign-in or reset, or setting it up.
   */
  purpose: EmailCodePurpose
}

/** What `phoneNumber.sendCode` receives. */
export interface PhoneCodeDelivery extends CodeDelivery {
  /** The phone number to send the code to. */
  to: string
  /**
   * - `signup`: proves a new user owns their phone number, before there's an account.
   * - `signin`: signs in with `signinCode.phoneNumber`.
   * - `phone_number_update`: proves a signed-in user owns the number they want to change to, or add.
   * - `identity_verification`: confirms it's the user before a sensitive change.
   * - `password_reset`: resets a password with `password.reset.phoneNumber`.
   * - `two_factor`: the second step of a password sign-in or reset, or setting it up.
   */
  purpose: PhoneCodePurpose
}

/**
 * How codes are sent. If you choose neither `emailAddress` nor `phoneNumber`, codes go to each one that
 * your app has, so adding `phoneNumber` later also turns on texts. If you choose any, only those that
 * are true are on.
 */
export interface CodeOptions {
  /** Set to false to turn this off. */
  enabled?: boolean
  /** Whether to send these codes by email, with `emailAddress.sendCode`. */
  emailAddress?: boolean
  /** Whether to send these codes by text, with `phoneNumber.sendCode`. */
  phoneNumber?: boolean
}

export type CodeChannel = "emailAddress" | "phoneNumber"
export type CodeChannels = Record<CodeChannel, boolean>

export const codeChannels: readonly CodeChannel[] = ["emailAddress", "phoneNumber"]

/** Only the ones that are true. Nothing is on by default. */
export function getChosenCodeChannels(options: CodeOptions): CodeChannels {
  return { emailAddress: options.emailAddress === true, phoneNumber: options.phoneNumber === true }
}

/** The same, but without a choice it's everything the app has. */
export function getCodeChannels(options: CodeOptions, available: CodeChannels): CodeChannels {
  return options.emailAddress === undefined && options.phoneNumber === undefined
    ? available
    : getChosenCodeChannels(options)
}

export function checkChosenCodeChannels(
  name: string,
  options: CodeOptions,
  available: CodeChannels
): void {
  for (const channel of codeChannels) {
    const chosen: unknown = options[channel]

    if (chosen !== undefined && typeof chosen !== "boolean") {
      throw new Error(`${name}.${channel} must be true or false`)
    }

    if (chosen === true && !available[channel]) {
      throw new Error(`${name}.${channel} needs ${channel}`)
    }
  }
}

export function checkCodeChannels(
  name: string,
  options: CodeOptions,
  available: CodeChannels
): void {
  checkChosenCodeChannels(name, options, available)
  const { emailAddress, phoneNumber } = getCodeChannels(options, available)

  if (!emailAddress && !phoneNumber) {
    throw new Error(
      `${name} needs emailAddress or phoneNumber set to true. To turn it off, set enabled to false`
    )
  }
}
