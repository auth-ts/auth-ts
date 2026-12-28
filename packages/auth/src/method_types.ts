import type { ActionName, ActionValues, SessionTokenKey } from "./action_definitions"
import type { ActionOf, Field, Has, IfUnresolved, KeyOfUnion, OAuth, Setups } from "./client_types"
import type { Auth } from "./index"

// What some methods need instead of an action. Saved data can still be read while its option is off.
type Feature =
  | "savedPasskeys"
  | "savedOAuthAccounts"
  | "savedTwoFactorMethods"
  | "savedRecoveryCodes"
  | "sessionJWTCookie"
  | "sessionJWTs"
  | "publicJWKs"

// A method that is part of a flow needs an action of that flow. The ones that return the token of a flow
// aren't in here, because they need any of the actions that take it.
interface Requirements {
  startApplicationAction: "cancel_application_action"
  completeApplicationAction: "cancel_application_action"
  createPasskeySigninAttempt: "verify_passkey_signin_webauthn_signature"
  getEmailCodeSigninSessionUserEmailAddress: "verify_email_code_signin_email_code"
  getPhoneCodeSigninSessionUserPhoneNumber: "verify_phone_code_signin_phone_code"
  getIdentityVerificationSessionUserEmailAddress: "verify_identity_verification_email_code"
  getIdentityVerificationSessionUserPhoneNumber: "verify_identity_verification_phone_code"
  getPasswordResetUserEmailAddress: "verify_password_reset_email_code"
  getPasswordResetUserPhoneNumber: "verify_password_reset_phone_code"
  getUserPasskeys: "savedPasskeys"
  getUserPasskeyCount: "savedPasskeys"
  getPasskey: "savedPasskeys"
  getWebauthnAuthenticatorName: "savedPasskeys"
  getUserOAuthAccounts: "savedOAuthAccounts"
  getOAuthAccount: "savedOAuthAccounts"
  getOAuthAccessToken: "savedOAuthAccounts"
  getOAuthUser: "savedOAuthAccounts"
  getUserTwoFactorMethods: "savedTwoFactorMethods"
  getUserRecoveryCodeCount: "savedRecoveryCodes"
  validateRequestSessionJWT: "sessionJWTCookie"
  createSessionJWT: "sessionJWTs"
  validateSessionJWT: "sessionJWTs"
  getJWKS: "publicJWKs"
}

type ReturnedToken<Method> = Method extends (request: Request) => Promise<infer Result>
  ? Extract<keyof Result, SessionTokenKey>
  : never

type ActionWith<Token> = {
  [A in ActionName]: Token extends KeyOfUnion<ActionValues<A>> ? A : never
}[ActionName]

type Method = keyof Auth

// Any of these is enough. Every setup has the methods without one.
type RequirementOf = {
  [M in Method]: M extends keyof Requirements ? Requirements[M] : ActionWith<ReturnedToken<Auth[M]>>
}

type When<Found, F extends Feature> = [Found] extends [never] ? never : F

// The same checks as in session_jwt.ts. While jwt is off, validateRequestSessionJWT reads the database,
// and the others refuse every call.
type JWTFeature<C, JWT> = JWT extends undefined
  ? "sessionJWTs"
  : JWT extends false | { enabled: false }
    ? "sessionJWTCookie"
    : | "sessionJWTs"
      | When<Has<C, "setCookie"> | Extract<Field<JWT, "enabled">, false>, "sessionJWTCookie">
      | When<Exclude<Field<JWT, "algorithm">, "HS256">, "publicJWKs">

type FeatureOf<C> = C extends unknown
  ? | When<Has<C, "passkey">, "savedPasskeys">
    | When<OAuth<C>, "savedOAuthAccounts">
    | When<Exclude<Field<Field<C, "passkey">, "allowPasskeyOnly">, false>, "savedRecoveryCodes">
    | When<Field<Field<C, "password">, "twoFactor">, "savedTwoFactorMethods" | "savedRecoveryCodes">
    | JWTFeature<C, "jwt" extends keyof C ? C["jwt"] : undefined>
  : never

type MethodFor<Available> = {
  [M in Method]: [RequirementOf[M]] extends [never]
    ? M
    : [Extract<RequirementOf[M], Available>] extends [never]
      ? never
      : M
}[Method]

/** The methods that at least one of the setups in this configuration can use. */
export type MethodName<C> = MethodFor<ActionOf<Setups<C>> | FeatureOf<C>>

// Stays undecided while any of the names depends on a type parameter.
type Decided<Names> = [Names] extends [never] ? "names" | "none" : "names" | "some"

// While it's undecided, a generic function can use every method. Whoever calls it gets the ones for
// their type.
//
// The last type is Pick<A, Names>, written out. With Pick itself, TypeScript 5.4 does 14% more type
// instantiations in the app from tests/helpers/consumer_app.ts.
export type PickMethods<A extends Auth, Names extends keyof A> = IfUnresolved<
  Decided<Names>,
  A,
  { [N in Names]: A[N] }
>
