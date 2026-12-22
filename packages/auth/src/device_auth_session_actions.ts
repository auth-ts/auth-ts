import type { ActionResult } from "./actions"
import { InvalidAuthSessionTokenError, validateAuthSessionToken } from "./auth_session"
import {
  getDeviceAuthSession,
  signOutAllDeviceAccounts,
  signOutDeviceAccount
} from "./device_auth_session"
import { ItemNotFoundError } from "./errors"
import { isSigninAllowed } from "./lifecycle"
import { logActionInternalError } from "./logging"
import type { Server } from "./server"

export const actionSwitchAccount = "switch_account"
export const actionSignOutAllAccounts = "sign_out_all_accounts"
const actionSignOut = "sign_out"

export async function switchAccountAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string
): Promise<ActionResult<"switch_account">> {
  try {
    const { authSessionToken, userId } = await getDeviceAuthSession(server, authSessionId)
    let signinAllowed: boolean

    try {
      signinAllowed = await isSigninAllowed(server, userId)
    } catch (error) {
      logActionInternalError(
        server,
        requestId,
        clientIPAddress,
        actionSwitchAccount,
        `failed to check if signin is allowed: ${String(error)}`
      )

      return { errorCode: "unexpected_error" }
    }

    if (!signinAllowed) {
      return { errorCode: "signin_not_allowed" }
    }

    // allowSignin can take a while, so the session may have ended by now.
    await validateAuthSessionToken(server, authSessionToken)
    return { values: { authSessionToken } }
  } catch (error) {
    if (error instanceof ItemNotFoundError || error instanceof InvalidAuthSessionTokenError) {
      return { errorCode: "auth_session_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSwitchAccount,
      `failed to validate device auth session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }
}

// sign_out for a chosen account. The browser holds its token, like it does for the current account.
export async function signOutDeviceAuthSessionAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionId: string,
  forgetDevice: boolean
): Promise<ActionResult<"sign_out">> {
  try {
    await signOutDeviceAccount(server, authSessionId, forgetDevice)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "auth_session_not_found" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOut,
      `failed to delete device auth session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}

export async function signOutAllAccountsAction(
  server: Server,
  requestId: string,
  clientIPAddress: string
): Promise<ActionResult<"sign_out_all_accounts">> {
  try {
    await signOutAllDeviceAccounts(server)
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionSignOutAllAccounts,
      `failed to delete device auth sessions: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  return { values: {} }
}
