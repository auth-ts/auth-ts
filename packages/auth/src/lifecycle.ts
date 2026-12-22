import { logActionInternalError } from "./logging"
import type { Server } from "./server"
import type { User } from "./user"

export interface SigninInfo {
  userId: string
  /** The body has already been read. */
  request: Request
}

export type AllowSignin = boolean | ((info: SigninInfo) => boolean | Promise<boolean>)

export interface SignupCompletedInfo {
  userId: string
  emailAddress: string | null
  phoneNumber: string | null
  /** The body has already been read. */
  request: Request
}

export interface SigninCompletedInfo {
  userId: string
  authSessionId: string
  /** Empty if it isn't known. */
  clientIPAddress: string
  /** The body has already been read. */
  request: Request
}

export interface AccountDeletedInfo {
  userId: string
  /** The body has already been read. */
  request: Request
}

export interface LifecycleOptions {
  /** Runs after someone creates an account. */
  onSignup?: (info: SignupCompletedInfo) => void | Promise<void>
  /** Runs after someone signs in to an account they already have. */
  onSignin?: (info: SigninCompletedInfo) => void | Promise<void>
  /** Runs after someone deletes their account. */
  onAccountDeleted?: (info: AccountDeletedInfo) => void | Promise<void>
}

export async function isSigninAllowed(server: Server, userId: string): Promise<boolean> {
  const { allowSignin, request } = server
  return typeof allowSignin === "function" ? await allowSignin({ userId, request }) : allowSignin
}

export async function callOnSignup(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  { id: userId, emailAddress, phoneNumber }: Pick<User, "id" | "emailAddress" | "phoneNumber">
): Promise<void> {
  const { onSignup, request } = server

  try {
    await onSignup?.({ userId, emailAddress, phoneNumber, request })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to call onSignup: ${formatError(error)}`
    )
  }
}

export async function callOnSignin(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  userId: string,
  authSessionId: string
): Promise<void> {
  const { onSignin, request } = server

  try {
    await onSignin?.({ userId, authSessionId, clientIPAddress, request })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to call onSignin: ${formatError(error)}`
    )
  }
}

export async function callOnAccountDeleted(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  userId: string
): Promise<void> {
  const { onAccountDeleted, request } = server

  try {
    await onAccountDeleted?.({ userId, request })
  } catch (error) {
    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to call onAccountDeleted: ${formatError(error)}`
    )
  }
}

// Some thrown values can't be converted.
function formatError(error: unknown): string {
  try {
    return String(error)
  } catch {
    return "unknown error"
  }
}
