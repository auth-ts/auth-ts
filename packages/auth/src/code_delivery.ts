import { checkSwitch, type Feature, getFeatureOptions, getOptionNames } from "./feature_options"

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
  /**
   * A copy of the request that asked for this code, such as to read the user's language. It has no body,
   * no `Authorization` headers and none of the cookies of auth.ts. Your own cookies are still there.
   *
   * The browser chooses its headers, so don't build a link from them or show them in a message.
   */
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
   * - `identity_verification`: confirms it's the user before a sensitive change. If they didn't ask for
   *   it, someone else may be signed in to their account.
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
   * - `identity_verification`: confirms it's the user before a sensitive change. If they didn't ask for
   *   it, someone else may be signed in to their account.
   * - `password_reset`: resets a password with `password.reset.phoneNumber`.
   * - `two_factor`: the second step of a password sign-in or reset, or setting it up.
   */
  purpose: PhoneCodePurpose
}

/**
 * How people can get these codes. If you choose neither `emailAddress` nor `phoneNumber`, every one that
 * your app has is available, so adding `phoneNumber` later also turns on texts. If you choose any, only
 * those that are true are. Each request still sends one code to one place.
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

/** Reads and checks each switch once. Everything after this has to use what it returns. */
export function readCodeSwitches(
  name: string,
  { enabled, emailAddress, phoneNumber }: CodeOptions
): CodeOptions {
  const switches = { enabled, emailAddress, phoneNumber }

  for (const [key, value] of Object.entries(switches)) {
    checkSwitch(`${name}.${key}`, value)
  }

  return switches
}

/**
 * Without a choice, codes can go everywhere, so a misspelled one must not count as none. This also checks
 * an option that is off, because it may be on the next time the app starts.
 */
export function resolveCodeOptions(
  name: string,
  option: Feature<CodeOptions> | undefined
): CodeOptions | undefined {
  const options: CodeOptions | undefined = getFeatureOptions(name, option)

  if (options === undefined) {
    return undefined
  }

  for (const key of getOptionNames(options)) {
    if (key !== "enabled" && !codeChannels.some((channel) => channel === key)) {
      throw new Error(
        `${name}.${key} isn't an option. ${name} only takes enabled, emailAddress and phoneNumber`
      )
    }
  }

  return readCodeSwitches(name, options)
}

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
    if (options[channel] === true && !available[channel]) {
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
