import type {
  ActionName,
  ActionInput,
  AvailableActions,
  AuthMethod,
  ActionOption
} from "./action_definitions"
import type { ActionResult, ActionInputParameter } from "./client"
import type { ActionHints } from "./action_hints"

// Widened settings retain all actions they might enable.
type Field<C, K extends PropertyKey> = C extends unknown
  ? K extends keyof C
    ? Exclude<C[K], undefined>
    : never
  : never
type Has<C, K extends string> = [Field<C, K>] extends [never] ? never : K
type On<C, K extends string> = [Field<C, K>] extends [{ enabled: false }] ? never : Has<C, K>
type Sends<C, K extends string, F extends string, Feature extends string> = [On<C, K>] extends [
  never
]
  ? never
  : [Has<Field<C, K>, F>] extends [never]
    ? never
    : Feature

type AllowsPasskeyOnly<C> = [On<C, "passkey">] extends [never]
  ? never
  : [Field<Field<C, "passkey">, "allowPasskeyOnly">] extends [false]
    ? never
    : "passkeyOnly" | "recoveryCodes"

type AccountSwitching<C, S = Field<C, "session">> = [Field<S, "accountSwitching">] extends [false]
  ? never
  : Has<S, "accountSwitching">

type TwoFactorMethods<T> =
  | ([Has<T, "sendTwoFactorEmailCode">] extends [never] ? never : "EmailCode")
  | ([Has<T, "sendTwoFactorPhoneCode">] extends [never] ? never : "PhoneCode")
  | ([Has<T, "totp">] extends [never] ? never : "TOTP")

type TwoFactor<C, T = Field<Field<C, "password">, "twoFactor">> = [T] extends [never]
  ? never
  : | "twoFactor"
    | "recoveryCodes"
    | `twoFactor${TwoFactorMethods<T>}`
    | ([On<C, "password">] extends [never]
        ? never
        : [T] extends [{ enabled: false }]
          ? never
          : "twoFactorRegistration" | `twoFactorRegistration${TwoFactorMethods<T>}`)

type AllowsRememberDevice<C, T = Field<Field<C, "password">, "twoFactor">> = [
  Field<T, "allowRememberDevice">
] extends [false]
  ? never
  : Has<T, "allowRememberDevice">

type OAuth<C> = [keyof Field<C, "oauth">] extends [never] ? never : Has<C, "oauth">

type IdentityCode<
  C,
  Identifier extends "emailAddress" | "phoneNumber",
  Send extends string,
  Method extends string
> = [Has<C, Identifier>] extends [never]
  ? never
  : [On<C, "passkey"> | On<C, "signinCode"> | OAuth<C>] extends [never]
    ? [TwoFactor<C>] extends [never]
      ? never
      : [Has<Field<C, Identifier>, Send> | Extract<TwoFactor<C>, `twoFactor${Method}`>] extends [
            never
          ]
        ? never
        : `identityVerification${Method}`
    : `identityVerification${Method}`

type IdentityVerification<C> =
  | ([On<C, "passkey"> | On<C, "signinCode"> | OAuth<C> | TwoFactor<C>] extends [never]
      ? never
      : "identityVerification")
  | IdentityCode<C, "emailAddress", "sendIdentityVerificationEmailCode", "EmailCode">
  | IdentityCode<C, "phoneNumber", "sendIdentityVerificationPhoneCode", "PhoneCode">

type Enabled<C> =
  | On<C, "password">
  | On<C, "passkey">
  | On<C, "signinCode">
  | OAuth<C>
  | Has<C, "emailAddress">
  | Has<C, "phoneNumber">
  | Has<C, "username">
  | AllowsPasskeyOnly<C>
  | AccountSwitching<C>
  | TwoFactor<C>
  | AllowsRememberDevice<C>
  | IdentityVerification<C>
  | ([Field<C, "applicationActions">] extends [readonly []] ? never : Has<C, "applicationActions">)
  | Sends<C, "signinCode", "sendSigninEmailCode", "signinEmailCode">
  | Sends<C, "signinCode", "sendSigninPhoneCode", "signinPhoneCode">
  | Sends<C, "password", "sendPasswordResetEmailCodeEmail", "passwordResetEmailCode">
  | Sends<C, "password", "sendPasswordResetPhoneCode", "passwordResetPhoneCode">

type Signup<E> =
  | ("emailAddress" extends E
      ? Extract<E, "password" | "passkey" | "signinEmailCode"> extends never
        ? never
        : "signupEmailAddress"
      : never)
  | ("phoneNumber" extends E
      ? Extract<E, "password" | "passkey" | "signinPhoneCode"> extends never
        ? never
        : "signupPhoneNumber"
      : never)

declare const capabilities: unique symbol
export type ClientCapabilities<C> = {
  readonly [capabilities]?: Enabled<C> | Signup<Enabled<C>>
}

type Intersect<U> = (U extends unknown ? (arg: U) => void : never) extends (arg: infer I) => void
  ? I
  : never

type Capability = AuthMethod | ActionOption

type Email = { emailAddress: string }
type Phone = { phoneNumber: string }
type Username = { username: string }

// What the endpoint needs to accept each identifier.
interface ActionIdentifiers {
  start_signup: { signupEmailAddress: Email; signupPhoneNumber: Phone }
  sign_in: { emailAddress: Email; phoneNumber: Phone; username: Username }
  start_password_reset: {
    passwordResetEmailCode: Email
    passwordResetPhoneCode: Phone
    username: Username
  }
}

type SignOutInput<Available> = [
  Extract<Available, "accountSwitching" | "allowRememberDevice">
] extends [never]
  ? Record<string, never>
  : Omit<
      ActionInput<"sign_out">,
      | ("accountSwitching" extends Available ? never : "authSessionId")
      | ("allowRememberDevice" extends Available ? never : "forgetDevice")
    >

type ParametersFor<A extends ActionName, Available extends Capability> = [Capability] extends [
  Available
]
  ? ActionInputParameter<A>
  : A extends keyof ActionIdentifiers
    ? [
        values: Extract<
          ActionInput<A>,
          ActionIdentifiers[A][Available & keyof ActionIdentifiers[A]]
        >
      ]
    : A extends "sign_out"
      ? [values?: SignOutInput<Available>]
      : "allowRememberDevice" extends Available
        ? ActionInputParameter<A>
        : "rememberDevice" extends keyof ActionInput<A>
          ? [values: Omit<ActionInput<A>, "rememberDevice">]
          : ActionInputParameter<A>

export type ArgumentsFor<A extends ActionName, Available extends Capability = Capability> = [
  action: A,
  ...values: ParametersFor<A, Available>
]
export type ResultFor<A extends ActionName> = Promise<ActionResult<A>>

type Send<Available extends Capability, Names extends ActionName = AvailableActions<Available>> = {
  // Literal overloads carry the action documentation into signature help.
  sendAction: Intersect<ActionHints<Available>[Names]> &
    (<A extends Names>(action: A, ...values: ParametersFor<A, Available>) => ResultFor<A>)
}
export type TypedClient<T> = typeof capabilities extends keyof T
  ? Send<Extract<T[typeof capabilities], Capability>>
  : Send<Capability>
