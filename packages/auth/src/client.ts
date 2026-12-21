import type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type ActionResult<A extends ActionName> =
  | { ok: true; values: ActionOutput<A> }
  | { ok: false; errorCode: ActionErrorCode<A> }

type ActionInputParameter<A extends ActionName> =
  {} extends ActionInput<A> ? [values?: ActionInput<A>] : [values: ActionInput<A>]

export interface AuthClient {
  sendAction<A extends ActionName>(
    action: A,
    ...parameters: ActionInputParameter<A>
  ): Promise<ActionResult<A>>
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
  fetch?: (url: string, init: RequestInit) => Promise<Response>
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath = "/auth" } = options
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
        body: JSON.stringify({ action, values: values ?? {} })
      })

      if (!response.ok) {
        throw new Error(`Unexpected response status code ${response.status}`)
      }

      return (await response.json()) as ActionResult<A>
    }
  }
}
