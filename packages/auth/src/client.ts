import type {
  IfSetupKnown,
  InputFor,
  InputParameter,
  Setup,
  SetupIn,
  KnownClient,
  UnknownClient
} from "./client_types"
import type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

/**
 * The server logs `requestId` with unexpected errors, or with every result if `logs.actionResult` is
 * on. If the request itself fails, there is no result and `sendAction` throws. See `AuthRequestError`.
 */
export type ActionResult<A extends ActionName> =
  | { ok: true; requestId: string; values: ActionOutput<A> }
  | { ok: false; requestId: string; errorCode: ActionErrorCode<A> }

// Written inline, TypeScript 7.1.2 overflows its stack on Parameters<TypedAuthClient<T>["sendAction"]>.
type ActionInputs<A extends ActionName, T> = {
  [K in A]: IfSetupKnown<
    T,
    [Setup] extends [SetupIn<T>] ? ActionInput<K> : InputFor<K, SetupIn<T>>,
    ActionInput<K>
  >
}

/**
 * What `sendAction` takes after the name of the action. Pass `typeof auth` as `T` for only what that
 * configuration takes.
 */
// The declarations of an app write this name with T, instead of how the values are worked out.
export type ActionInputParameter<A extends ActionName, T = unknown> = InputParameter<
  A,
  ActionInputs<A, T>
>

// The type argument of AuthClient if you leave it out. An explicit one is never the same, not even
// never or any.
declare const omitted: unique symbol
type IsOmitted<T> =
  (<Value>() => Value extends T ? 1 : 2) extends <Value>() => Value extends typeof omitted ? 1 : 2
    ? true
    : false

/**
 * A client that can send every action. For one that only has what a configuration accepts, use
 * `TypedAuthClient<typeof auth>`.
 */
// The declarations of an app can only write a sendAction that depends on a type parameter as
// AuthClient<T>["sendAction"]. TypeScript looks up a property of an interface right away, so this
// can't be one.
export type AuthClient<T = typeof omitted> = IfSetupKnown<
  T,
  IsOmitted<T> extends true
    ? {
        sendAction<A extends ActionName>(
          action: A,
          ...parameters: ActionInputParameter<A>
        ): Promise<ActionResult<A>>
      }
    : KnownClient<T>,
  UnknownClient
>

// Give declaration emit a public name for the overloads instead of expanding every action.
export interface TypedAuthClient<T = unknown> {
  sendAction: AuthClient<T>["sendAction"]
}

export interface AuthClientOptions {
  baseURL?: string
  basePath?: string
  /** `sendAction` throws the errors of this function unchanged. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  /**
   * For account switching: the ID of the session the page shows. If another account is active by
   * then, actions that read the current session change nothing and return
   * invalid_session_token. Actions that don't read it ignore this, such as sign_in,
   * switch_account and sign_out with a sessionId.
   */
  getSessionId?: () => string | undefined
}

/**
 * `sendAction` throws this if the response isn't 2xx, such as a 429 when an IP address sends too many
 * requests. It has no `errorCode` or `requestId`. After a 5xx, the action may still have worked, so
 * check before you send it again. If there is no response at all, you get the error from `fetch`.
 */
export class AuthRequestError extends Error {
  public override name = "AuthRequestError"

  /** The HTTP status code of the response. */
  readonly status: number

  constructor(status: number) {
    super(`Unexpected response status code ${status}`)
    this.status = status
  }
}

// Frees the connection. The caller doesn't wait, because this can fail or never finish.
async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // The status says more about what went wrong.
  }
}

/**
 * Pass `typeof auth` to suggest only configured actions. Use a type-only import for the server.
 *
 * `sendAction` returns typed errors as `{ ok: false, errorCode }`, and throws if the request fails.
 */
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
        void cancelBody(response)
        throw new AuthRequestError(response.status)
      }

      return (await response.json()) as ActionResult<A>
    }
  }
}
