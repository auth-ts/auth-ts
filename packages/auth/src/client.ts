import { resolveBasePath } from "./base_path"
import type {
  IfSetupKnown,
  InputFor,
  InputParameter,
  Setup,
  SetupIn,
  KnownClient,
  UnknownClient
} from "./client_types"
import type {
  ActionErrorCode,
  ActionInput,
  ActionName,
  ActionOutput,
  TwoFactorStartingAction
} from "./action_definitions"

export type { ActionErrorCode, ActionInput, ActionName, ActionOutput } from "./action_definitions"

/**
 * The server logs `requestId` with unexpected errors, or with every result if `logs.actionResult` is
 * on. If the request itself fails, or the response isn't an action result, `sendAction` throws. See
 * `AuthRequestError`.
 */
export type ActionResult<A extends ActionName> =
  | { ok: true; requestId: string; values: ActionOutput<A> }
  | {
      ok: false
      requestId: string
      // Other actions return two_factor_required without starting a second step.
      errorCode:
        | Exclude<ActionErrorCode<A>, StartedStep<A>>
        | ActionErrorCode<Exclude<A, TwoFactorStartingAction>>
    }
  | {
      ok: false
      requestId: string
      errorCode: StartedStep<A>
      /** Pass it to the actions of the second step. */
      twoFactorVerificationSessionId: string
    }

type StartedStep<A extends ActionName> = A extends TwoFactorStartingAction
  ? "two_factor_required"
  : never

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

/**
 * A client that can send every action. For one that only has what a configuration accepts, use
 * `TypedAuthClient<typeof auth>`.
 */
export interface AuthClient {
  sendAction<A extends ActionName>(
    action: A,
    ...parameters: ActionInputParameter<A>
  ): Promise<ActionResult<A>>
}

/**
 * The type of `sendAction` by itself. Pass `typeof auth` as `T` for only the actions and values that
 * configuration accepts.
 */
// The declarations of an app write this name when T is a type parameter, such as in
// <T>() => createAuthClient<T>().sendAction. TypeScript looks up a property of an interface right away,
// so TypedAuthClient<T>["sendAction"] can't do that.
//
// With the ["sendAction"] inside, on each client, editors with TypeScript 6 or older don't suggest the
// values of an action.
export type SendAction<T = unknown> = IfSetupKnown<T, KnownClient<T>, UnknownClient>["sendAction"]

/** The client that `createAuthClient<T>()` returns. */
export interface TypedAuthClient<T = unknown> {
  sendAction: SendAction<T>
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
 *
 * A 2xx response that isn't JSON throws a `SyntaxError`, and other JSON than an action result throws a
 * `TypeError`. The action may have worked then too.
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
 * `sendAction` returns typed errors as `{ ok: false, errorCode }`, and throws if the request fails or
 * the response isn't an action result. The action may still have worked then, so check before you send
 * it again.
 */
export function createAuthClient<T = unknown>(options?: AuthClientOptions): TypedAuthClient<T>

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const { baseURL = "", basePath } = options
  const actionURL = `${baseURL.replace(/\/$/, "")}${resolveBasePath(basePath)}/action`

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

      const result = (await response.json()) as Partial<
        Record<"ok" | "requestId" | "values" | "errorCode", unknown>
      > | null

      // Every result has these. What else is in it depends on the action, and isn't checked.
      if (
        typeof result?.ok !== "boolean" ||
        typeof result.requestId !== "string" ||
        (result.ok
          ? !result.values || typeof result.values !== "object" || Array.isArray(result.values)
          : typeof result.errorCode !== "string")
      ) {
        throw new TypeError("The response isn't an action result")
      }

      return result as ActionResult<A>
    }
  }
}
