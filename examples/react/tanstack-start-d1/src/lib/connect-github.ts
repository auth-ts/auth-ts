export const CONNECT_GITHUB = {
  provider: "github",
  redirect: "/account",
  errorRedirect: "/account"
}

export const connectFailures: Record<string, string> = {
  providerDenied: "Linking GitHub was cancelled.",
  providerRejected: "GitHub could not be linked. Please try again.",
  providerUnavailable: "GitHub did not respond. Please try again.",
  providerConflict:
    "That GitHub account is already connected to a different user.",
  invalidState: "That attempt to link GitHub expired. Please start again.",
  unauthenticated:
    "You were signed out before GitHub could be linked. Please start again.",
  invalidCode: "That attempt to link GitHub expired. Please start again.",
  sessionMismatch:
    "That attempt to link GitHub was started from another session. Please start again.",
  verificationRequired: "Verify your identity before linking GitHub."
}
