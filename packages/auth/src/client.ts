export type ActionResult<T> = { ok: true; values: T } | { ok: false; errorCode: string }

export interface AuthClient {
  sendAction<T = {}>(action: string, values: object): Promise<ActionResult<T>>
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath = "/auth" } = options
  const actionURL = `${baseURL.replace(/\/$/, "")}${basePath}/action`

  return {
    async sendAction<T>(action: string, values: object): Promise<ActionResult<T>> {
      const response = await fetch(actionURL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, values })
      })
      if (!response.ok) {
        throw new Error(`Unexpected response status code ${response.status}`)
      }
      return (await response.json()) as ActionResult<T>
    }
  }
}
