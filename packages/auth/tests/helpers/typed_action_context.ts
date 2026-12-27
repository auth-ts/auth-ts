import { logActionInternalError } from "../../src/logging"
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

export const bind = (unbound: Server): void => {
  // @ts-expect-error there's no such action
  bindActionContext(server, { requestId, clientIPAddress, actionName: "sign_inn" })
  bindActionContext(unbound, { requestId, clientIPAddress, actionName: "sign_in" })
  logActionInternalError(unbound, message)
}
