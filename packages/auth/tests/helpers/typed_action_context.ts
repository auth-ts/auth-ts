import { startPasskeySigninAction } from "../../src/actions"
import { notifySignedIn } from "../../src/emails"
import { callOnSignin } from "../../src/lifecycle"
import {
  logActionErrorResult,
  logActionEvent,
  logActionInternalError,
  logActionSuccessResult,
  logRequestEmail,
  logRequestPhoneMessage
} from "../../src/logging"
import { logApplicationActionStartedRequestEvent } from "../../src/request_events"
import { type ActionServer, bindActionContext, type Server } from "../../src/server"

// Only compiled, by `pnpm typecheck`.
declare const server: Server
declare const actionServer: ActionServer
declare const requestId: string
declare const clientIPAddress: string
declare const message: string

export const logErrors = (): void => {
  logActionInternalError(actionServer, message)
  // @ts-expect-error the old form, where a handler could name another action
  logActionInternalError(actionServer, requestId, clientIPAddress, "sign_in", message)
  // @ts-expect-error the action on its own
  logActionInternalError(actionServer, "sign_in", message)
  // @ts-expect-error functions outside of an action, such as getUser, aren't dispatched
  logActionInternalError(server, message)
  // @ts-expect-error the context can't be replaced
  actionServer.actionContext = { requestId, clientIPAddress, actionName: "sign_in" }
  // @ts-expect-error the action can't be changed
  actionServer.actionContext.actionName = "sign_in"
}

// Everything else about a request takes its ID and address from the same place.
export const logRequests = (): void => {
  logActionSuccessResult(actionServer)
  logActionErrorResult(actionServer, "conflict")
  logActionEvent(actionServer, "signed_in", {})
  logRequestEmail(actionServer, "user@example.com", "signin_email_code")
  logRequestPhoneMessage(actionServer, "+14155550123", "signin_phone_code")
  void notifySignedIn(actionServer, null)
  void callOnSignin(actionServer, "user", "session")
  void startPasskeySigninAction(actionServer)
  // @ts-expect-error not dispatched
  logActionSuccessResult(server)
  // @ts-expect-error not dispatched
  logActionErrorResult(server, "conflict")
  // @ts-expect-error not dispatched
  logActionEvent(server, "signed_in", {})
  // @ts-expect-error not dispatched
  logRequestEmail(server, "user@example.com", "signin_email_code")
  // @ts-expect-error not dispatched
  logRequestPhoneMessage(server, "+14155550123", "signin_phone_code")
  // @ts-expect-error not dispatched
  void notifySignedIn(server, null)
  // @ts-expect-error the old form
  logActionSuccessResult(actionServer, requestId, clientIPAddress, "sign_in")
  // @ts-expect-error the old form
  void callOnSignin(actionServer, clientIPAddress, "user", "session")
  // @ts-expect-error the old form
  void startPasskeySigninAction(actionServer, requestId, clientIPAddress)
}

// The app's own server starts an application action, so its request isn't dispatched and has to say
// what it logs.
export const logApplicationAction = (): void =>
  logApplicationActionStartedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    "session",
    "user",
    "action",
    "export_data",
    null
  )

export const bind = (unbound: Server): void => {
  // @ts-expect-error there's no such action
  bindActionContext(server, { requestId, clientIPAddress, actionName: "sign_inn" })
  bindActionContext(unbound, { requestId, clientIPAddress, actionName: "sign_in" })
  logActionInternalError(unbound, message)
}
