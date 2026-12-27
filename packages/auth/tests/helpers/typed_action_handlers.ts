import type { ActionName } from "../../src/action_definitions"
import {
  cancelIdentityVerificationAction,
  cancelPasskeyDeletionAction,
  cancelPasswordUpdateSessionAction,
  getWebauthnCredentialIdsAction,
  setPasswordResetNewPasswordAction,
  startEmailCodeSigninAction
} from "../../src/actions"
import { startPhoneCodeSigninAction } from "../../src/phone_number_actions"
import type { ActionHandlers } from "../../src/routes"
import type { ActionServer } from "../../src/server"

// Only compiled, by `pnpm typecheck`. These are the mistakes TypeScript has to find in the handlers.
// It can't tell two handlers with the same types apart, so other tests have to.
declare function check(handlers: ActionHandlers): void
declare function handle<A extends ActionName>(actionName: A, handler: ActionHandlers[A]): void
declare const handlers: ActionHandlers
declare const server: ActionServer
declare const requestedName: string
declare const signupValues: Parameters<ActionHandlers["cancel_signup"]>[1]
declare const passwordUpdateValues: Parameters<ActionHandlers["cancel_password_update"]>[1]

const { cancel_password_update: _, ...others } = handlers

check(handlers)
// @ts-expect-error every action needs an entry
check(others)
// @ts-expect-error there's no action with that name
check({ ...handlers, cancel_password_change: handlers.cancel_password_update })

handle("cancel_password_update", (server, values) => {
  const sessionToken = values.getSessionToken("sessionToken")
  const updateToken = values.getSessionToken("passwordUpdateSessionToken")
  return cancelPasswordUpdateSessionAction(server, sessionToken, updateToken)
})

handle("start_phone_code_signin", (server, values, requestId, clientIPAddress) =>
  startPhoneCodeSigninAction(server, requestId, clientIPAddress, values.getString("phoneNumber"))
)

// The handler of another action, with the same parameters.
// @ts-expect-error returns the errors of deleting a passkey
handle("cancel_password_update", (server, values) => {
  const sessionToken = values.getSessionToken("sessionToken")
  const updateToken = values.getSessionToken("passwordUpdateSessionToken")
  return cancelPasskeyDeletionAction(server, sessionToken, updateToken)
})

handle("start_phone_code_signin", (server, values, requestId, clientIPAddress) =>
  // @ts-expect-error returns the token of signing in by email
  startEmailCodeSigninAction(server, requestId, clientIPAddress, values.getString("phoneNumber"))
)

handle("sign_out_all_devices", (server, values) =>
  // @ts-expect-error returns only errors of this action, but also a value
  getWebauthnCredentialIdsAction(server, values.getSessionToken("sessionToken"))
)

// @ts-expect-error returns the change that it cancelled
handle("revoke_identity_verification_email_code", (server, values) => {
  const sessionToken = values.getSessionToken("sessionToken")
  const identityToken = values.getSessionToken("identityVerificationSessionToken")
  return cancelIdentityVerificationAction(server, sessionToken, identityToken)
})

// Inputs
// @ts-expect-error the cookie of another action
signupValues.getSessionToken("passwordUpdateSessionToken")
// @ts-expect-error an input of another action
passwordUpdateValues.getString("newPassword")

handle("set_password_reset_new_password", (server, values, requestId, clientIPAddress) => {
  const token = values.getSessionToken("passwordResetSessionToken")
  const newPassword = values.getStringOrNull("newPassword")
  // @ts-expect-error only updating a password can remove it
  return setPasswordResetNewPasswordAction(server, requestId, clientIPAddress, token, newPassword)
})

// Results
handle("cancel_signup", async () => ({ values: {} }))
handle("cancel_signup", async () => ({ errorCode: "conflict" }))
// @ts-expect-error a value that the action doesn't have
handle("cancel_signup", async () => ({ values: { signupSessionToken: "" } }))
// @ts-expect-error a value is missing
handle("start_signup", async () => ({ values: {} }))
// @ts-expect-error only other actions return this error
handle("cancel_signup", async () => ({ errorCode: "passkey_not_found" }))

// Calls
void handlers.cancel_signup(server, signupValues, "", "")
// @ts-expect-error the values of another action
void handlers.cancel_signup(server, passwordUpdateValues, "", "")
// @ts-expect-error a name from a request has to be checked first
export const unchecked: unknown = handlers[requestedName]
