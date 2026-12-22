import {
  IdentityNotVerifiedError,
  InvalidApplicationActionSessionTokenError,
  InvalidAuthSessionTokenError
} from "@auth-ts/auth"
import { createServerFn } from "@tanstack/react-start"
import { getRequest } from "@tanstack/react-start/server"
import { auth } from "./auth"

function getErrorCode(error: unknown): string {
  if (error instanceof InvalidAuthSessionTokenError) {
    return "invalid_auth_session_token"
  }

  if (error instanceof InvalidApplicationActionSessionTokenError) {
    return "invalid_application_action_session_token"
  }

  if (error instanceof IdentityNotVerifiedError) {
    return "identity_not_verified"
  }

  throw error
}

export const startDataExport = createServerFn({ method: "POST" })
  .validator((authSessionId: string) => authSessionId)
  .handler(async ({ data: authSessionId }) => {
    const request = getRequest()

    try {
      // Another tab may have switched accounts since the page was loaded.
      const { authSession } = await auth.validateRequestAuthSessionToken(request)

      if (authSession.id !== authSessionId) {
        return { errorCode: "invalid_auth_session_token" }
      }

      // Every export gets its own ID, so one confirmation is only good for one export.
      await auth.startApplicationAction(request, {
        action: "export_data",
        operationId: crypto.randomUUID()
      })
    } catch (error) {
      return { errorCode: getErrorCode(error) }
    }

    return { errorCode: null }
  })

export const exportData = createServerFn({ method: "POST" })
  .validator((operationId: string) => operationId)
  .handler(async ({ data: operationId }) => {
    const request = getRequest()
    let userId: string

    try {
      const { authSession } = await auth.validateRequestAuthSessionToken(request)
      userId = authSession.userId
      await auth.completeApplicationAction(request, { action: "export_data", operationId })
    } catch (error) {
      return { errorCode: getErrorCode(error), dataExport: null }
    }

    // Confirming it's you doesn't decide what you can see. This only reads the user's own data.
    const user = await auth.getUser(userId)
    const passkeys = await auth.getUserPasskeys(userId)
    const oauthAccounts = await auth.getUserOAuthAccounts(userId)
    const authSessions = await auth.getUserAuthSessions(userId)

    return {
      errorCode: null,
      dataExport: {
        exportedAt: new Date().toISOString(),
        user: {
          id: user.id,
          emailAddress: user.emailAddress,
          phoneNumber: user.phoneNumber,
          username: user.displayUsername
        },
        passkeys: passkeys.map(({ id, name }) => ({ id, name })),
        connectedAccounts: oauthAccounts.map(({ provider, label }) => ({ provider, label })),
        activeSessions: authSessions.map(({ ipAddress, ipCountry, userAgent, createdAt }) => ({
          ipAddress,
          ipCountry,
          userAgent,
          createdAt: createdAt.toISOString()
        }))
      }
    }
  })
