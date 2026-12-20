export const CONNECT_GITHUB = {
  provider: "github",
  redirect: "/account",
  errorRedirect: "/account"
}

export const connectFailures: Record<string, string> = {
  provider_denied: "Linking GitHub was cancelled.",
  provider_rejected: "GitHub could not be linked. Please try again.",
  provider_unavailable: "GitHub did not respond. Please try again.",
  provider_conflict:
    "That GitHub account is already connected to a different user.",
  invalid_state: "That attempt to link GitHub expired. Please start again.",
  invalid_auth_session_token:
    "You were signed out before GitHub could be linked. Please start again.",
  invalid_provider_connection_session_token:
    "That attempt to link GitHub expired. Please start again.",
  session_mismatch:
    "That attempt to link GitHub was started from another session. Please start again.",
  identity_not_verified: "Verify your identity before linking GitHub."
}
