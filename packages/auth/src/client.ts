import type { TypedClient } from "./client_types"
import type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type ActionResult<A extends ActionName> =
  | { ok: true; values: ActionOutput<A> }
  | { ok: false; errorCode: ActionErrorCode<A> }

export type ActionInputParameter<A extends ActionName> =
  {} extends ActionInput<A> ? [values?: ActionInput<A>] : [values: ActionInput<A>]

export interface AuthClient {
  sendAction<A extends ActionName>(
    action: A,
    ...parameters: ActionInputParameter<A>
  ): Promise<ActionResult<A>>
}

// Give declaration emit a public name for the overloads instead of expanding every action.
export interface TypedAuthClient<T = unknown> {
  sendAction: TypedClient<T>["sendAction"]
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /** The auth session ID the page was loaded with. Actions fail with invalid_auth_session_token if another account is active by then. */
  getAuthSessionId?: () => string | undefined
}

/** Pass `typeof auth` to suggest only configured actions. Use a type-only import for the server. */
export function createAuthClient<T = unknown>(options?: AuthClientOptions): TypedAuthClient<T>

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath = "/api/auth" } = options
  const actionURL = `${baseURL.replace(/\/$/, "")}${basePath}/action`

  return {
    async sendAction<A extends ActionName>(
      action: A,
      ...[values]: ActionInputParameter<A>
    ): Promise<ActionResult<A>> {
      const response = await (options.fetch ?? fetch)(actionURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action,
          authSessionId: options.getAuthSessionId?.(),
          values: values ?? {}
        })
      })

      if (!response.ok) {
        throw new Error(`Unexpected response status code ${response.status}`)
      }

      return (await response.json()) as ActionResult<A>
    }
  }
}
