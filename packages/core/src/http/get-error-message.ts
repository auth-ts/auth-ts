import type { AuthErrorCode } from "./error-response"

/**
 * The built-in English message for every error code.
 *
 * Complete by construction: the `Record` is not `Partial`, so adding a code to
 * {@link AuthErrorCode} without writing its message is a compile error rather
 * than a blank string discovered in production.
 *
 * The wording rule matches the logging rule — no identifiers, no secrets. A
 * message never echoes back the email or phone number it was given, because
 * error text is the one part of a failed request that reliably reaches a screen,
 * a screenshot, or a support ticket.
 */
export const builtInErrorMessages: Record<AuthErrorCode, string> = {
  rateLimited: "Too many attempts. Please try again in {retryAfter} seconds.",
  invalidCode: "That code is not valid. Request a new one and try again.",
  incorrectCode: "Incorrect code.",
  verificationRequired: "Confirm it's you to continue.",
  conflict: "That step is not available right now.",
  unauthenticated: "You are not signed in.",
  providerConflict: "That account is already connected to a different user.",
  providerDenied: "That sign-in was cancelled.",
  providerRejected: "That sign-in could not be completed. Please try again.",
  providerEmailUnverified:
    "Verify your email address with that provider, then try again.",
  invalidState: "That sign-in attempt expired. Please start again.",
  channelNotConfigured: "That sign-in method is not available.",
  invalidField: "Some of the submitted fields are not accepted.",
  invalidEmailAddress:
    "Enter a lowercase email address with a dot in its domain.",
  notFound: "Not found.",
  methodNotAllowed: "That method is not allowed here.",
  forbiddenOrigin: "This request came from a site that is not allowed.",
  unsupportedMediaType: "Requests must be sent as application/json.",
  payloadTooLarge: "The request body is too large.",
  guestCannotReceiveCode:
    "Add an email address or phone number before continuing.",
  guestRequiresSignOut: "Sign out before continuing as a guest.",
  emailTaken: "That email address already belongs to an account.",
  phoneNumberTaken: "That phone number already belongs to an account.",
  providerUnavailable:
    "The sign-in provider did not respond. Please try again.",
  providerReconnectRequired:
    "Reconnect that account to continue using it here.",
  passkeySigninAttemptNotFound:
    "That passkey sign-in expired. Please start again.",
  passkeyNotFound: "That passkey is not registered here.",
  userMismatch: "That passkey belongs to a different account.",
  sessionMismatch: "That step was started from another session. Start again.",
  newEmailAddressAlreadySet:
    "A new email address was already set for this step.",
  newEmailAddressNotSet: "Set the new email address first.",
  newPhoneNumberAlreadySet: "A new phone number was already set for this step.",
  newPhoneNumberNotSet: "Set the new phone number first.",
  emailCodeNotIssued: "Request a code first.",
  phoneCodeNotIssued: "Request a code first.",
  invalidWebauthnAuthenticatorData: "That passkey response was not accepted.",
  invalidWebauthnClientDataJSON: "That passkey response was not accepted.",
  invalidWebauthnSignature: "That passkey could not be verified.",
  invalidOrUnsupportedPublicKey: "That kind of passkey is not supported.",
  webauthnCredentialIdAlreadyUsed: "That passkey is already registered.",
  webauthnCredentialAlreadySet: "A passkey was already created for this step.",
  webauthnCredentialNotSet: "Create the passkey before naming it.",
  passkeyLimitReached: "You have reached the limit of 10 passkeys.",
  invalidPasskeyName:
    "Use 1 to 50 letters, numbers and symbols, without double quotes.",
  invalidPassword:
    "Use 10 to 100 unaccented letters, numbers, symbols and spaces, with no space at the start or end.",
  weakPassword:
    "That password has appeared in a data breach. Choose a different one.",
  incorrectPassword: "Incorrect password.",
  userNotFound: "No account has that email address.",
  emailAddressNotVerified: "Verify your email address first.",
  emailAddressAlreadyVerified: "That email address is already verified.",
  userIdentityAlreadyVerified: "That code was already verified.",
  internalError: "Something went wrong."
}

/** Consumer message overrides: a partial overlay per locale. */
export type LocaleMessages = Partial<Record<AuthErrorCode, string>>

/** Server-side message localization. */
export interface LocalizationOptions {
  /** Falls back to this locale when the request matches none. @default "en" */
  defaultLocale?: string
  /** Per-locale overrides. Partial — anything missing falls through, never blank. */
  messages?: Record<string, LocaleMessages>
}

/**
 * Resolves the message for a code in a locale.
 *
 * Fallback is per key, not per locale: a German overlay that translates two of
 * thirteen codes yields German for those two and English for the rest, rather
 * than an empty string for the eleven it forgot.
 *
 * `{retryAfter}` is the only interpolation, and it applies to consumer overrides
 * too.
 */
export function getErrorMessage(
  code: AuthErrorCode,
  locale: string | undefined,
  localization: LocalizationOptions | undefined,
  values: { retryAfter?: number } = {}
) {
  const defaultLocale = localization?.defaultLocale ?? "en"
  const template =
    (locale ? localization?.messages?.[locale]?.[code] : undefined) ??
    localization?.messages?.[defaultLocale]?.[code] ??
    builtInErrorMessages[code]

  return values.retryAfter === undefined
    ? template
    : template.replaceAll("{retryAfter}", String(values.retryAfter))
}
