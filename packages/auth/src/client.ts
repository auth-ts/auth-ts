import type { InputParameter, TypedClient } from "./client_types"
import type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

/** The server logs `requestId` with unexpected errors, or with every result if `logs.actionResult` is on. */
export type ActionResult<A extends ActionName> =
  | { ok: true; requestId: string; values: ActionOutput<A> }
  | { ok: false; requestId: string; errorCode: ActionErrorCode<A> }

// Written inline, TypeScript 7.1.2 overflows its stack on Parameters<TypedAuthClient<T>["sendAction"]>.
type ActionInputs<A extends ActionName> = { [K in A]: ActionInput<K> }

export type ActionInputParameter<A extends ActionName> = InputParameter<A, ActionInputs<A>>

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
  /**
   * For account switching: the ID of the session the page shows. If another account is active by
   * then, actions that read the current session change nothing and return
   * invalid_session_token. Actions that don't read it ignore this, such as sign_in,
   * switch_account and sign_out with a sessionId.
   */
  getSessionId?: () => string | undefined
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
          sessionId: options.getSessionId?.(),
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
