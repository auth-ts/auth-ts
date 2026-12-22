export function getAccountRecoveryErrorRedirect(errorCode: string): string | null {
  if (errorCode === "invalid_account_recovery_session_token") {
    alert("Your session has expired.")
    return "/recover-account"
  }

  return null
}
