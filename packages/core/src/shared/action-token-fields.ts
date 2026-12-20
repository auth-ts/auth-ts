/** Each verified action's token field. */
export const ACTION_TOKEN_FIELDS = {
  email_address_update: "emailUpdateSessionToken",
  phone_number_update: "phoneNumberUpdateSessionToken",
  account_deletion: "accountDeletionSessionToken",
  session_revocation: "sessionRevocationSessionToken",
  passkey_registration: "passkeyRegistrationSessionToken",
  passkey_deletion: "passkeyDeletionSessionToken",
  provider_connection: "providerConnectionSessionToken",
  identity_deletion: "identityDeletionSessionToken",
  password_update: "passwordUpdateSessionToken",
  username_update: "usernameUpdateSessionToken"
} as const

/** An action that needs an identity check. */
export type VerifiedAction = keyof typeof ACTION_TOKEN_FIELDS
