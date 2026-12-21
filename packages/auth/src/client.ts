export type ActionResult<T> = { ok: true; values: T } | { ok: false; errorCode: string }

export interface AuthClient {
  sendAction<T = {}>(action: string, values: object): Promise<ActionResult<T>>
}

export interface AuthClientOptions {
  baseURL?: string
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const actionURL = `${(options.baseURL ?? "").replace(/\/+$/, "")}/auth/action`

  return {
    async sendAction<T>(action: string, values: object): Promise<ActionResult<T>> {
      let response: Response
      try {
        response = await fetch(actionURL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, values })
        })
      } catch (error) {
        throw new Error("Failed to fetch request", { cause: error })
      }

      if (!response.ok) {
        await response.body?.cancel()
        throw new Error(`Unexpected response status code ${response.status}`)
      }

      const result = (await response.json()) as ActionResult<T>
      if (!result.ok) {
        return { ok: false, errorCode: result.errorCode }
      }
      return { ok: true, values: result.values }
    }
  }
}
