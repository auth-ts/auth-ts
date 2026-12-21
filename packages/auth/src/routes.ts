import * as actions from "./actions"
import { type Action, type ActionResult, ActionValues, InvalidActionValuesError } from "./actions"
import {
  logActionErrorResult,
  logActionInternalError,
  logActionSuccessResult,
  type RequestContext
} from "./logging"
import {
  clearDataBackgroundJob,
  createServer,
  getRequestContext,
  type Server,
  type SharedServer
} from "./server"

const actionMap: Record<string, Action> = {
  [actions.actionStartSignup]: actions.startSignupAction,
  [actions.actionCancelSignup]: actions.cancelSignupAction,
  [actions.actionSendSignupEmailAddressVerificationCode]:
    actions.sendSignupEmailAddressVerificationCodeAction,
  [actions.actionVerifySignupEmailAddressVerificationCode]:
    actions.verifySignupEmailAddressVerificationCodeAction,
  [actions.actionSetSignupPassword]: actions.setSignupPasswordAction,
  [actions.actionCompleteSignupWithoutPasskeyRegistration]:
    actions.completeSignupWithoutPasskeyRegistrationAction,
  [actions.actionSetSignupPasskeyWebauthnCredential]:
    actions.setSignupPasskeyWebauthnCredentialAction,
  [actions.actionSetSignupPasskeyName]: actions.setSignupPasskeyNameAction,
  [actions.actionSignIn]: actions.signInAction,
  [actions.actionSignOut]: actions.signOutAction,
  [actions.actionSignOutAllDevices]: actions.signOutAllDevicesAction,
  [actions.actionStartEmailCodeSignin]: actions.startEmailCodeSigninAction,
  [actions.actionCancelEmailCodeSignin]: actions.cancelEmailCodeSigninAction,
  [actions.actionVerifyEmailCodeSigninEmailCode]: actions.verifyEmailCodeSigninEmailCodeAction,
  [actions.actionStartPasskeySignin]: actions.startPasskeySigninAction,
  [actions.actionCancelPasskeySignin]: actions.cancelPasskeySigninAction,
  [actions.actionVerifyPasskeySigninWebauthnSignature]:
    actions.verifyPasskeySigninWebauthnSignatureAction,
  [actions.actionGetWebauthnCredentialIds]: actions.getWebauthnCredentialIdsAction,
  [actions.actionCancelIdentityVerification]: actions.cancelIdentityVerificationAction,
  [actions.actionVerifyIdentityVerificationPasskeyWebauthnSignature]:
    actions.verifyIdentityVerificationPasskeyWebauthnSignatureAction,
  [actions.actionIssueIdentityVerificationEmailCode]:
    actions.issueIdentityVerificationEmailCodeAction,
  [actions.actionRevokeIdentityVerificationEmailCode]:
    actions.revokeIdentityVerificationEmailCodeAction,
  [actions.actionVerifyIdentityVerificationEmailCode]:
    actions.verifyIdentityVerificationEmailCodeAction,
  [actions.actionStartEmailAddressUpdate]: actions.startEmailAddressUpdateAction,
  [actions.actionCancelEmailAddressUpdate]: actions.cancelEmailAddressUpdateAction,
  [actions.actionVerifyEmailAddressUpdateUserPassword]:
    actions.verifyEmailAddressUpdateUserPasswordAction,
  [actions.actionSetEmailAddressUpdateNewEmailAddress]:
    actions.setEmailAddressUpdateNewEmailAddressAction,
  [actions.actionSendEmailAddressUpdateNewEmailAddressVerificationCode]:
    actions.sendEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  [actions.actionVerifyEmailAddressUpdateNewEmailAddressVerificationCode]:
    actions.verifyEmailAddressUpdateNewEmailAddressVerificationCodeAction,
  [actions.actionStartPasskeyRegistration]: actions.startPasskeyRegistrationAction,
  [actions.actionCancelPasskeyRegistration]: actions.cancelPasskeyRegistrationAction,
  [actions.actionSetPasskeyRegistrationPasskeyWebauthnCredential]:
    actions.setPasskeyRegistrationPasskeyWebauthnCredentialAction,
  [actions.actionSetPasskeyRegistrationPasskeyName]:
    actions.setPasskeyRegistrationPasskeyNameAction,
  [actions.actionStartPasskeyDeletion]: actions.startPasskeyDeletionAction,
  [actions.actionCancelPasskeyDeletion]: actions.cancelPasskeyDeletionAction,
  [actions.actionConfirmPasskeyDeletion]: actions.confirmPasskeyDeletionAction,
  [actions.actionStartAccountDeletion]: actions.startAccountDeletionAction,
  [actions.actionCancelAccountDeletion]: actions.cancelAccountDeletionAction,
  [actions.actionVerifyAccountDeletionUserPassword]:
    actions.verifyAccountDeletionUserPasswordAction,
  [actions.actionConfirmAccountDeletion]: actions.confirmAccountDeletionAction,
  [actions.actionStartPasswordUpdate]: actions.startPasswordUpdateSessionAction,
  [actions.actionCancelPasswordUpdate]: actions.cancelPasswordUpdateSessionAction,
  [actions.actionVerifyPasswordUpdateUserPassword]:
    actions.verifyPasswordUpdateSessionUserPasswordAction,
  [actions.actionSetPasswordUpdateNewPassword]: actions.setPasswordUpdateSessionNewPasswordAction,
  [actions.actionStartPasswordReset]: actions.startPasswordResetAction,
  [actions.actionCancelPasswordReset]: actions.cancelPasswordResetAction,
  [actions.actionVerifyPasswordResetEmailCode]: actions.verifyPasswordResetEmailCodeAction,
  [actions.actionSetPasswordResetNewPassword]: actions.setPasswordResetNewPasswordAction
}

const maxBodySize = 1024 * 16

export async function handleRequest(
  shared: SharedServer,
  request: Request
): Promise<Response | null> {
  const context = getRequestContext(shared, request)
  if (context.clientIPAddress !== "" && !shared.requestRateLimit.consume(context.clientIPAddress)) {
    return new Response(null, { status: 429 })
  }

  const url = new URL(request.url)
  const path =
    url.pathname.endsWith("/") && url.pathname !== "/" ? url.pathname.slice(0, -1) : url.pathname

  if (path === "/auth/action" && request.method === "POST") {
    await clearDataBackgroundJob(shared)
    const server = await createServer(shared, request)
    return await actionRoute(server, request, context)
  }
  return null
}

async function actionRoute(
  server: Server,
  request: Request,
  context: RequestContext
): Promise<Response> {
  if (request.headers.get("Sec-Fetch-Site") !== "same-origin") {
    return new Response(null, { status: 403 })
  }

  const contentTypeHeader = request.headers.get("Content-Type")
  if (contentTypeHeader === null) {
    return new Response(null, { status: 415 })
  }
  const [mediaType, ...parameters] = contentTypeHeader
    .split(";")
    .map((part) => part.trim().toLowerCase())
  if (mediaType !== "application/json") {
    return new Response(null, { status: 415 })
  }
  for (const parameter of parameters) {
    const [name, value] = parameter.split("=").map((part) => part.trim())
    if (name === "charset" && value?.replaceAll('"', "") !== "utf-8") {
      return new Response(null, { status: 415 })
    }
  }

  const bodyBytes = new Uint8Array(await request.arrayBuffer())
  if (bodyBytes.byteLength > maxBodySize) {
    return new Response(null, { status: 400 })
  }

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bodyBytes))
  } catch {
    return new Response(null, { status: 400 })
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return new Response(null, { status: 400 })
  }
  const { action: actionName, values } = body as { action?: unknown; values?: unknown }
  if (
    typeof actionName !== "string" ||
    typeof values !== "object" ||
    values === null ||
    Array.isArray(values)
  ) {
    return new Response(null, { status: 400 })
  }

  const action = Object.hasOwn(actionMap, actionName) ? actionMap[actionName] : undefined
  if (action === undefined) {
    return new Response(null, { status: 400 })
  }

  let result: ActionResult
  try {
    result = await action(server, context, new ActionValues(values as Record<string, unknown>))
  } catch (error) {
    if (error instanceof InvalidActionValuesError) {
      return new Response(null, { status: 400 })
    }
    logActionInternalError(server, context, actionName, String(error))
    result = { errorCode: "unexpected_error" }
  }

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-cache, no-store, must-revalidate"
  })

  if ("errorCode" in result) {
    logActionErrorResult(server, context, actionName, result.errorCode)
    return new Response(
      JSON.stringify({ ok: false, requestId: context.requestId, errorCode: result.errorCode }),
      {
        status: 200,
        headers
      }
    )
  }

  logActionSuccessResult(server, context, actionName)
  return new Response(
    JSON.stringify({ ok: true, requestId: context.requestId, values: result.values }),
    {
      status: 200,
      headers
    }
  )
}
