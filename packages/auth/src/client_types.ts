import type { ActionName, AvailableActions, AuthMethod, ActionOption } from "./action_definitions"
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

type Enabled<C> =
  | On<C, "password">
  | On<C, "passkey">
  | On<C, "signinCode">
  | ([keyof Field<C, "oauth">] extends [never] ? never : Has<C, "oauth">)
  | Has<C, "emailAddress">
  | Has<C, "phoneNumber">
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

export type ArgumentsFor<A extends ActionName> = [action: A, ...values: ActionInputParameter<A>]
export type ResultFor<A extends ActionName> = Promise<ActionResult<A>>

type Send<Names extends ActionName> = {
  // Literal overloads carry the action documentation into signature help.
  sendAction: Intersect<ActionHints[Names]> &
    (<A extends Names>(action: A, ...values: ActionInputParameter<A>) => ResultFor<A>)
}
export type TypedClient<T> = typeof capabilities extends keyof T
  ? Send<AvailableActions<Extract<T[typeof capabilities], AuthMethod | ActionOption>>>
  : Send<ActionName>
