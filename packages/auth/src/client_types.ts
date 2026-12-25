import type {
  ActionName,
  ActionInput,
  ActionInputKey,
  AvailableActions,
  AuthMethod,
  ActionOption
} from "./action_definitions"
import type { ActionResult, ActionInputParameter } from "./client"
import type { ActionHints } from "./action_hints"
import type { OAuthProvider } from "./oauth"
import type { AuthOptions } from "./server"
import type { TOTPOptions } from "./two_factor_options"

// Widened settings retain all actions they might enable.
type Field<C, K extends PropertyKey> = C extends unknown
  ? K extends keyof C
    ? Exclude<C[K], undefined>
    : never
  : never
type Has<C, K extends string> = [Field<C, K>] extends [never] ? never : K
type Active<T, K> = T extends { enabled: false } ? never : K
type On<C, K extends string> = Active<Field<C, K>, K>
// A variable can have functions for both. The server only uses those of a configured identifier, so each
// setup in a union is checked on its own.
type Sends<
  C,
  Identifier extends "emailAddress" | "phoneNumber",
  K extends string,
  F extends string,
  Feature extends string
> = C extends unknown
  ? [Has<C, Identifier>] extends [never]
    ? never
    : [On<C, K>] extends [never]
      ? never
      : [Has<Field<C, K>, F>] extends [never]
        ? never
        : Feature
  : never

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

type KeyOfUnion<T> = T extends unknown ? keyof T : never
type OAuth<C> = [KeyOfUnion<Field<C, "oauth">>] extends [never] ? never : Has<C, "oauth">
type ProviderOf<P> = P extends unknown ? Exclude<P[keyof P], undefined> : never
type EnabledOAuth<C> = Active<ProviderOf<Field<C, "oauth">>, "oauth">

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
  | Sends<C, "emailAddress", "signinCode", "sendSigninEmailCode", "signinEmailCode">
  | Sends<C, "phoneNumber", "signinCode", "sendSigninPhoneCode", "signinPhoneCode">
  | Sends<
      C,
      "emailAddress",
      "password",
      "sendPasswordResetEmailCodeEmail",
      "passwordResetEmailCode"
    >
  | Sends<C, "phoneNumber", "password", "sendPasswordResetPhoneCode", "passwordResetPhoneCode">

// createSharedServer throws these too, for settings that are only known when the app runs.
interface NeedsSigninMethod {
  "turn on password, signinCode or an oauth provider": never
}

interface NeedsIdentityVerification {
  "add sendIdentityVerificationEmailCode or sendIdentityVerificationPhoneCode when totp is the only second step": never
}

interface AlwaysOffersTOTP {
  password: { enabled?: true; twoFactor: { enabled?: true; totp: object } }
}

/** `never` unless a setup can't work whatever its dynamic settings turn out to be. */
export type ConfigurationProblem<C> = 0 extends 1 & C
  ? never // C is any.
  : | ([On<C, "password"> | On<C, "signinCode"> | EnabledOAuth<C>] extends [never]
        ? NeedsSigninMethod
        : never)
    | ([C] extends [AlwaysOffersTOTP]
        ? [Extract<IdentityVerification<C>, `identityVerification${string}Code`>] extends [never]
          ? NeedsIdentityVerification
          : never
        : never)

type UnknownKey<Options, Known> = Exclude<KeyOfUnion<Options>, KeyOfUnion<Known>>
type TwoFactorField<C> = Field<Field<C, "password">, "twoFactor">

type NestedOption =
  | "emailAddress"
  | "phoneNumber"
  | "username"
  | "password"
  | "passkey"
  | "signinCode"
  | "session"
  | "jwt"
  | "cookies"
  | "logs"

/** `never` without misspelled options inside of these. */
export type UnknownNestedOption<C> =
  | { [K in NestedOption]: UnknownKey<Field<C, K>, Field<AuthOptions, K>> }[NestedOption]
  | UnknownKey<TwoFactorField<C>, TwoFactorField<AuthOptions>>
  | UnknownKey<Field<TwoFactorField<C>, "totp">, TOTPOptions>

type ProblemKey<P> = [P] extends [never] ? "options" | "valid" : "options" | "invalid"

// The functions compare equal when the options depend on a type parameter, which leaves the check to
// createSharedServer.
export type CheckConfiguration<P> = {
  [K in ProblemKey<P>]: (() => ProblemKey<P>) extends () => K
    ? unknown
    : [P] extends [never]
      ? unknown
      : P
}[ProblemKey<P>]

type AuthInput<Config, Providers> = AuthOptions &
  Config &
  Record<Exclude<keyof Config, keyof AuthOptions>, never> & { oauth?: Providers | undefined }

type KnownProvider<P> = { [K in keyof P as K extends keyof OAuthProvider ? K : never]: P[K] }
type KnownProviders<P> = { [Name in keyof P]: KnownProvider<P[Name]> }

type UnknownProviderKey<P> =
  string extends KeyOfUnion<P> ? never : UnknownKey<ProviderOf<P>, OAuthProvider>

// Generic when P depends on a type parameter, because only then do the functions compare equal.
type Choose<P, Options, Known, Generic> = [P] extends [never]
  ? Options
  : {
      [K in ProblemKey<P>]: (() => ProblemKey<P>) extends () => K ? Generic : Known
    }[ProblemKey<P>]

// Known leaves out a provider's extra fields, so a typo in one branch of a condition can't make itself
// a valid option. Variables can still have them.
//
// Pick infers the option keys without inferring the values twice. InferredKeys stays never when the
// call has type arguments, which keeps the types they name. When Config depends on a type parameter,
// only TOAuthProviders can show whether a provider has extra fields.
export type OptionsParameter<
  Config,
  TOAuthProviders,
  InferredKeys extends keyof AuthOptions,
  Shape = Config,
  Options = AuthInput<Shape, TOAuthProviders>,
  Known = AuthInput<Omit<Shape, "oauth">, KnownProviders<TOAuthProviders>>
> = Choose<
  [InferredKeys] extends [never]
    ? never
    : [Field<Config, "oauth">] extends [TOAuthProviders]
      ? UnknownProviderKey<Field<Config, "oauth">>
      : never,
  Options,
  Known,
  NoInfer<Choose<UnknownProviderKey<TOAuthProviders>, Options, Known, Options>> &
    Pick<AuthOptions, InferredKeys>
>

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

type Values<Input> = {} extends Input ? [values?: Input] : [values: Input]

type ValuesForAll<Boxed> = Intersect<Boxed> extends { input: infer Input } ? Values<Input> : never

// An action that can be one of several needs values that all of them accept. The functions compare
// equal when A is a type parameter, so that a function can be generic over the action.
export type InputParameter<A extends ActionName, Inputs extends Record<A, unknown>> = {
  [K in A]: (() => A) extends () => K
    ? Values<Inputs[K]>
    : ValuesForAll<{ [N in A]: { input: Inputs[N] } }[A]>
}[A]

type SignOutInput<Available> = [
  Extract<Available, "accountSwitching" | "allowRememberDevice">
] extends [never]
  ? Record<string, never>
  : Omit<
      ActionInput<"sign_out">,
      | ("accountSwitching" extends Available ? never : "sessionId")
      | ("allowRememberDevice" extends Available ? never : "forgetDevice")
    >

type InputFor<
  A extends ActionName,
  Available extends Capability
> = A extends keyof ActionIdentifiers
  ? Extract<ActionInput<A>, ActionIdentifiers[A][Available & keyof ActionIdentifiers[A]]>
  : A extends "sign_out"
    ? SignOutInput<Available>
    : "rememberDevice" extends ActionInputKey<A>
      ? "allowRememberDevice" extends Available
        ? ActionInput<A>
        : Omit<ActionInput<A>, "rememberDevice">
      : ActionInput<A>

type ParametersFor<A extends ActionName, Available extends Capability> = [Capability] extends [
  Available
]
  ? ActionInputParameter<A>
  : InputParameter<A, { [K in A]: InputFor<K, Available> }>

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
