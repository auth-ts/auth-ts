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
import type { CodeOptions } from "./code_delivery"
import type { OAuthProvider } from "./oauth"
import type { AuthOptions } from "./server"
import type { TOTPOptions } from "./two_factor_options"

// Widened settings retain all actions they might enable. So does any, which is why the checks for a
// setting that's off exclude its value first: any extends false, but Exclude<any, false> isn't never.
export type Field<C, K extends PropertyKey> = C extends unknown
  ? K extends keyof C
    ? Exclude<C[K], undefined>
    : never
  : never
export type Has<C, K extends string> = [Field<C, K>] extends [never] ? never : K
// false is the same as { enabled: false }.
type Off = false | { enabled: false }
type Active<T, K> = T extends Off ? never : K
type On<C, K extends string> = Active<Field<C, K>, K>
type CodeChannel = "emailAddress" | "phoneNumber"
type CodeNames = { emailAddress: "Email"; phoneNumber: "Phone" }
type Chooses<T, K extends string> = K extends unknown
  ? [Exclude<Field<T, K>, false>] extends [never]
    ? never
    : K
  : never

// How codes can be sent with these CodeOptions. Without a choice, it's everything the app has. Each
// member of a union is checked on its own, here and below, because the server only gets one of them.
type ChannelsOf<Codes> = Codes extends Off
  ? never
  : Codes extends { emailAddress: boolean } | { phoneNumber: boolean }
    ? Chooses<Codes, CodeChannel>
    : CodeChannel

type Sends<C, Codes, Feature extends string> = {
  [K in CodeChannel]: [Has<C, K>] extends [never]
    ? never
    : [Extract<ChannelsOf<Codes>, K>] extends [never]
      ? never
      : `${Feature}${CodeNames[K]}Code`
}[CodeChannel]

// These are on without a choice, so leaving them out is the same as true.
type OnByDefault<T, K extends string> = T extends unknown
  ? K extends keyof T
    ? undefined extends T[K]
      ? Exclude<T[K], undefined> | true
      : T[K]
    : true
  : never

type ResetOf<Password> = Password extends Off ? never : OnByDefault<Password, "reset">

type AllowsPasskeyOnly<C, Passkey = Field<C, "passkey">> = Passkey extends Off
  ? never
  : [Exclude<Field<Passkey, "allowPasskeyOnly">, false>] extends [never]
    ? never
    : "passkeyOnly" | "recoveryCodes"

type AccountSwitching<C, S = Field<C, "session">> = [
  Exclude<Field<S, "accountSwitching">, false>
] extends [never]
  ? never
  : "accountSwitching"

type TwoFactorMethods<T> =
  | ([Chooses<T, "emailAddress">] extends [never] ? never : "EmailCode")
  | ([Chooses<T, "phoneNumber">] extends [never] ? never : "PhoneCode")
  | ([Has<T, "totp">] extends [never] ? never : "TOTP")

type TwoFactor<C, T = Field<Field<C, "password">, "twoFactor">> = T extends unknown
  ? | "twoFactor"
    | "recoveryCodes"
    | `twoFactor${TwoFactorMethods<T>}`
    | ([On<C, "password">] extends [never]
        ? never
        : T extends { enabled: false }
          ? never
          : "twoFactorRegistration" | `twoFactorRegistration${TwoFactorMethods<T>}`)
  : never

type AllowsRememberDevice<C, T = Field<Field<C, "password">, "twoFactor">> = [
  Exclude<Field<T, "allowRememberDevice">, false>
] extends [never]
  ? never
  : "allowRememberDevice"

export type KeyOfUnion<T> = T extends unknown ? keyof T : never
export type OAuth<C> = [KeyOfUnion<Field<C, "oauth">>] extends [never] ? never : Has<C, "oauth">
type ProviderOf<P> = P extends unknown ? Exclude<P[keyof P], undefined> : never
type EnabledOAuth<C> = Active<ProviderOf<Field<C, "oauth">>, "oauth">

type IdentityCode<C, K extends CodeChannel> = [Has<C, K>] extends [never]
  ? never
  : [On<C, "passkey"> | On<C, "signinCode"> | OAuth<C>] extends [never]
    ? [
        | Extract<ChannelsOf<OnByDefault<TwoFactorField<C>, "identityVerification">>, K>
        | Extract<TwoFactor<C>, `twoFactor${CodeNames[K]}Code`>
      ] extends [never]
      ? never
      : `identityVerification${CodeNames[K]}Code`
    : `identityVerification${CodeNames[K]}Code`

type IdentityVerification<C> =
  | ([On<C, "passkey"> | On<C, "signinCode"> | OAuth<C> | TwoFactor<C>] extends [never]
      ? never
      : "identityVerification")
  | IdentityCode<C, "emailAddress">
  | IdentityCode<C, "phoneNumber">

// Which strategies the option can have for users. With an optional "user", that's also the default.
type UserIds<Id> = Id extends string
  ? Id
  : Id extends { user: {} }
    ? Id["user"]
    : Field<Id, "user" | "default">

// The ones that leave the ID to the database. Only Postgres makes UUIDs itself, and it's the only one
// whose Drizzle connection has execute.
type DatabaseIds<D> =
  | "integer"
  | ("execute" extends KeyOfUnion<Field<D, "db">> ? "uuid" : never)
  | ("postgresql" extends Field<D, "dialect"> ? "uuid" : never)

/** Whether the database makes the IDs of users. Also `true` if the type doesn't say. */
export type DatabaseMakesUserIds<D> = D extends { makesUserIds: infer B }
  ? true extends B
    ? true
    : false
  : [Extract<UserIds<Field<D, "id">>, DatabaseIds<D>>] extends [never]
    ? false
    : true

type NeedsUserHandle<C> = C extends unknown
  ? [On<C, "passkey">] extends [never]
    ? never
    : DatabaseMakesUserIds<Field<C, "database">>
  : never

// If the database makes them, a passkey sign-in has to send the user handle. Sending one is never wrong, so
// that's also so if it's only possible, such as in one of several configurations. It needs all of them.
type OptionalUserHandle<C> = true extends NeedsUserHandle<C> ? never : "optionalUserHandle"

// A variable with [] has the type never[], and names that aren't known yet are strings.
type ConfirmedOperation<
  C,
  Names = Field<C, "applicationActions">
> = Names extends readonly (infer Name)[] ? Name : never

type Enabled<C> =
  | On<C, "password">
  | On<C, "passkey">
  | On<C, "signinCode">
  | OAuth<C>
  | Has<C, "emailAddress">
  | Has<C, "phoneNumber">
  | On<C, "username">
  | AllowsPasskeyOnly<C>
  | AccountSwitching<C>
  | TwoFactor<C>
  | AllowsRememberDevice<C>
  | IdentityVerification<C>
  | ([ConfirmedOperation<C>] extends [never] ? never : "applicationActions")
  | Sends<C, Field<C, "signinCode">, "signin">
  | Sends<C, ResetOf<Field<C, "password">>, "passwordReset">

// createSharedServer throws these too, for settings that are only known when the app runs.
interface NeedsSigninMethod {
  "turn on password, signinCode or an oauth provider": never
}

interface NeedsIdentityVerification {
  "password.twoFactor.identityVerification can't be off when totp is the only second step": never
}

type InvalidCodeChannels<Message extends string> = { [K in Message]: never }

interface AlwaysOffersTOTP {
  password: { enabled?: true; twoFactor: { enabled?: true; totp: object } }
}

/**
 * `never` unless a setup can't work whatever its dynamic settings turn out to be. C is its Constraint
 * when TypeScript couldn't infer it, which says nothing about the setup.
 */
export type ConfigurationProblem<C, Constraint> = [Constraint] extends [C]
  ? never // Also if C is any.
  : | ([On<C, "password"> | On<C, "signinCode"> | EnabledOAuth<C>] extends [never]
        ? NeedsSigninMethod
        : never)
    | ([C] extends [AlwaysOffersTOTP]
        ? [Extract<IdentityVerification<C>, `identityVerification${string}Code`>] extends [never]
          ? NeedsIdentityVerification
          : never
        : never)
    | ([CodeChannelProblem<C>] extends [never] ? never : InvalidCodeChannels<CodeChannelProblem<C>>)

type CodeChannelProblem<C> = C extends unknown
  ? | UnknownCodeOption<"signinCode", Field<C, "signinCode">>
    | UnknownCodeOption<"password.reset", Field<Field<C, "password">, "reset">>
    | UnknownCodeOption<
        "password.twoFactor.identityVerification",
        Field<TwoFactorField<C>, "identityVerification">
      >
    | UnusableCodes<C, "signinCode", Field<C, "signinCode">>
    | (Field<C, "password"> extends infer Password
        ? [MayBeOff<Password>] extends [never]
          ? UnusableCodes<C, "password.reset", Field<Password, "reset">>
          : never
        : never)
    | MissingChannel<C, "password.twoFactor", TwoFactorField<C>>
    | (TwoFactorField<C> extends infer T
        ? T extends object
          ? [TwoFactorMethods<T>] extends [never]
            ? "set emailAddress or phoneNumber to true in password.twoFactor, or add totp"
            : UnusableCodes<
                C,
                "password.twoFactor.identityVerification",
                Field<T, "identityVerification">
              >
          : never
        : never)
  : never

// TypeScript allows other properties in a variable elsewhere, but here one could be a misspelled choice.
type UnknownCodeOption<Name extends string, Codes> = Codes extends object
  ? string extends keyof Codes
    ? never // Also if Codes is any.
    : `${Name}.${Exclude<keyof Codes, keyof CodeOptions | symbol>} isn't an option, only enabled, emailAddress and phoneNumber are`
  : never

type MayBeOff<T> = T extends false
  ? true
  : [Extract<Field<T, "enabled">, false>] extends [never]
    ? never
    : true

// What is off can choose anything, and so can what might be.
type UnusableCodes<C, Name extends string, Codes> = Codes extends unknown
  ? [MayBeOff<Codes>] extends [never]
    ? [ChannelsOf<Codes>] extends [never]
      ? `set emailAddress or phoneNumber to true in ${Name}, or turn it off`
      : MissingChannel<C, Name, Codes>
    : never
  : never

// A boolean could be false when the option is missing, but true can't.
type MissingChannel<C, Name extends string, Codes> = {
  [K in CodeChannel]: false extends Field<Codes, K>
    ? never
    : true extends Field<Codes, K>
      ? [Has<C, K>] extends [never]
        ? `${Name}.${K} needs ${K}`
        : never
      : never
}[CodeChannel]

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

/** `never` without options that auth.ts doesn't have. */
export type UnknownOption<C> =
  | UnknownKey<C, AuthOptions>
  | { [K in NestedOption]: UnknownKey<Field<C, K>, Field<AuthOptions, K>> }[NestedOption]
  | UnknownKey<TwoFactorField<C>, TwoFactorField<AuthOptions>>
  | UnknownKey<Field<TwoFactorField<C>, "totp">, TOTPOptions>
  | UnknownKey<Field<TwoFactorField<C>, "identityVerification">, boolean | CodeOptions>
  | UnknownKey<Field<Field<C, "password">, "reset">, boolean | CodeOptions>

/**
 * `Generic` while Keys depends on a type parameter, and `Known` after that. A plain conditional type
 * would stay undecided inside a generic function, which could then use neither.
 *
 * Until then, TypeScript can't take Keys apart, so K stands for all of it and the functions compare
 * equal. After that, K is one name at a time, and a function that returns any of the names isn't one that
 * returns K. Keys therefore has to end up with at least two names. With only one, they'd still be equal.
 *
 * Adding unknown doesn't change the type. Without it, errors before TypeScript 7 show IfUnresolved<...>
 * instead of the options that createAuth takes.
 */
// oxlint-disable-next-line typescript/no-redundant-type-constituents
export type IfUnresolved<Keys extends PropertyKey, Generic, Known> = unknown &
  {
    [K in Keys]: (() => Keys) extends () => K ? Generic : Known
  }[Keys]

type ProblemKey<P> = [P] extends [never] ? "options" | "valid" : "options" | "invalid"

// When the options depend on a type parameter, this leaves the check to createSharedServer.
export type CheckConfiguration<P> = IfUnresolved<
  ProblemKey<P>,
  unknown,
  [P] extends [never] ? unknown : P
>

type NamedOption<K> = K extends keyof AuthOptions ? "named" : never
// In an object, because a conditional type is never decided while either side is generic by itself.
type OptionNames<C> = { name: "named" } extends { name: NamedOption<keyof C> }
  ? "options" | "named"
  : "options" | "unnamed"

/** `Generic` while C is a type parameter itself, such as Options extends AuthOptions. */
export type IfTypeParameter<C, Generic, Known> = IfUnresolved<OptionNames<C>, Generic, Known>

// With { ...options, passkey }, the type would combine both passkeys instead of replacing the first, and
// could leave out a method.
export type OnlyTypeParameter<C> = IfTypeParameter<C, unknown, never>

type AuthInput<Config, Providers> = AuthOptions &
  Config &
  Record<Exclude<keyof Config, keyof AuthOptions>, never> & { oauth?: Providers | undefined }

type KnownProvider<P> = { [K in keyof P as K extends keyof OAuthProvider ? K : never]: P[K] }
type KnownProviders<P> = { [Name in keyof P]: KnownProvider<P[Name]> }

type UnknownProviderKey<P> =
  string extends KeyOfUnion<P> ? never : UnknownKey<ProviderOf<P>, OAuthProvider>

type Choose<P, Options, Known, Generic> = [P] extends [never]
  ? Options
  : IfUnresolved<ProblemKey<P>, Generic, Known>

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

// The last one adds no actions, and only lets one of them leave out a value.
type Capability = AuthMethod | ActionOption | "optionalUserHandle"

/** What one set of options turns on. A conditional configuration has several. */
export interface Setup {
  has: Capability
}

type SetupOf<C, Shared> = C extends unknown
  ? { has: Enabled<C> | Signup<Enabled<C>> | Shared }
  : never

// Two-step verification stays set up while passwords are off, but some of its actions need both.
type WithPassword<C, Password> = Password extends unknown
  ? Omit<C, "password"> & { password: Password }
  : never

export type Setups<C, Shared = OptionalUserHandle<C>> = C extends unknown
  ? "password" extends keyof C
    ? SetupOf<WithPassword<C, C["password"]>, Shared>
    : SetupOf<C, Shared>
  : never

declare const capabilities: unique symbol
export type ClientCapabilities<C> = {
  readonly [capabilities]?: Setups<C>
}

type Intersect<U> = (U extends unknown ? (arg: U) => void : never) extends (arg: infer I) => void
  ? I
  : never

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

type InputWith<
  A extends ActionName,
  Available extends Capability
> = A extends keyof ActionIdentifiers
  ? Extract<ActionInput<A>, ActionIdentifiers[A][Available & keyof ActionIdentifiers[A]]>
  : A extends "sign_out"
    ? SignOutInput<Available>
    : A extends "verify_passkey_signin_webauthn_signature"
      ? "optionalUserHandle" extends Available
        ? ActionInput<A>
        : ActionInput<A> & { webauthnUserHandle: string }
      : "rememberDevice" extends ActionInputKey<A>
        ? "allowRememberDevice" extends Available
          ? ActionInput<A>
          : Omit<ActionInput<A>, "rememberDevice">
        : ActionInput<A>

export type ActionOf<S extends Setup> = S extends unknown ? AvailableActions<S["has"]> : never

// What the setups that have the action take.
export type InputFor<A extends ActionName, S extends Setup> = S extends unknown
  ? A extends AvailableActions<S["has"]>
    ? InputWith<A, S["has"]>
    : never
  : never

type ParametersFor<A extends ActionName, S extends Setup> = [Setup] extends [S]
  ? ActionInputParameter<A>
  : InputParameter<A, { [K in A]: InputFor<K, S> }>

export type ArgumentsFor<A extends ActionName, S extends Setup = Setup> = [
  action: A,
  ...values: ParametersFor<A, S>
]
export type ResultFor<A extends ActionName> = Promise<ActionResult<A>>

type Send<S extends Setup, T, Names extends ActionName = ActionOf<S>> = {
  // Literal overloads carry the action documentation into signature help.
  sendAction: Intersect<ActionHints<S>[Names]> &
    (<A extends Names>(action: A, ...values: ActionInputParameter<A, T>) => ResultFor<A>)
}
export type SetupIn<T> = typeof capabilities extends keyof T
  ? Extract<T[typeof capabilities], Setup>
  : Setup

type ClientKey<S extends Setup> = [ActionOf<S>] extends [never]
  ? "client" | "none"
  : "client" | "some"

// Inside a function whose own type parameter is T, nobody knows the setup yet.
export type IfSetupKnown<T, Known, Unknown> = IfUnresolved<ClientKey<SetupIn<T>>, Unknown, Known>

export type KnownClient<T> = Send<SetupIn<T>, T>
// Such a function can send every action, like it can use every method of auth.
export type UnknownClient = Send<Setup, unknown>
