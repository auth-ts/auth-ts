import type { ActionResult } from "./actions"
import type { AuthSession } from "./auth_session"
import {
  completeEmailAddressRemoval,
  type EmailAddressUpdateSession,
  InvalidEmailAddressUpdateSessionTokenError,
  validateEmailAddressUpdateSessionToken
} from "./email_address_update"
import { sendNotificationEmail } from "./emails"
import { ItemNotFoundError, LastSigninMethodError } from "./errors"
import {
  emailTypeEmailAddressRemovedNotification,
  emailTypePasswordRemovedNotification,
  logActionInternalError
} from "./logging"
import { validateActionAuthSession } from "./oauth_actions"
import {
  completePasswordRemoval,
  InvalidPasswordUpdateSessionTokenError,
  type PasswordUpdateSession,
  validatePasswordUpdateSessionToken
} from "./password_update"
import {
  completePhoneNumberRemoval,
  InvalidPhoneNumberUpdateSessionTokenError,
  type PhoneNumberUpdateSession,
  validatePhoneNumberUpdateSessionToken
} from "./phone_number_update"
import {
  logEmailAddressRemovalCompletedRequestEvent,
  logPasswordRemovalCompletedRequestEvent,
  logPhoneNumberRemovalCompletedRequestEvent
} from "./request_events"
import type { Server } from "./server"
import { getUser } from "./user"

export const actionConfirmEmailAddressRemoval = "confirm_email_address_removal"
export const actionConfirmPhoneNumberRemoval = "confirm_phone_number_removal"
export const actionConfirmPasswordRemoval = "confirm_password_removal"

async function validateActionEmailAddressUpdateSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string
): Promise<
  | { authSession: AuthSession; emailAddressUpdateSession: EmailAddressUpdateSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_email_address_update_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let emailAddressUpdateSession

  try {
    emailAddressUpdateSession = await validateEmailAddressUpdateSessionToken(
      server,
      emailAddressUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidEmailAddressUpdateSessionTokenError) {
      return { errorCode: "invalid_email_address_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate email address update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (emailAddressUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!emailAddressUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { authSession, emailAddressUpdateSession }
}

export async function confirmEmailAddressRemovalAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  emailAddressUpdateSessionToken: string
): Promise<ActionResult<"confirm_email_address_removal">> {
  const validated = await validateActionEmailAddressUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmEmailAddressRemoval,
    authSessionToken,
    emailAddressUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, emailAddressUpdateSession } = validated

  if (!emailAddressUpdateSession.removal) {
    return { errorCode: "conflict" }
  }

  let emailAddress: string

  try {
    emailAddress = await completeEmailAddressRemoval(
      server,
      emailAddressUpdateSession.id,
      authSession.userId
    )
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmEmailAddressRemoval,
      `failed to complete email address removal: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logEmailAddressRemovalCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    emailAddressUpdateSession.id,
    emailAddress
  )

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionConfirmEmailAddressRemoval,
    emailAddress,
    emailTypeEmailAddressRemovedNotification,
    server.emails.sendEmailAddressRemovedNotificationEmail
  )

  return { values: {} }
}

async function validateActionPhoneNumberUpdateSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string
): Promise<
  | { authSession: AuthSession; phoneNumberUpdateSession: PhoneNumberUpdateSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_phone_number_update_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "identity_not_verified"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let phoneNumberUpdateSession

  try {
    phoneNumberUpdateSession = await validatePhoneNumberUpdateSessionToken(
      server,
      phoneNumberUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPhoneNumberUpdateSessionTokenError) {
      return { errorCode: "invalid_phone_number_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate phone number update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (phoneNumberUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!phoneNumberUpdateSession.identityVerified) {
    return { errorCode: "identity_not_verified" }
  }

  return { authSession, phoneNumberUpdateSession }
}

export async function confirmPhoneNumberRemovalAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  phoneNumberUpdateSessionToken: string
): Promise<ActionResult<"confirm_phone_number_removal">> {
  const validated = await validateActionPhoneNumberUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmPhoneNumberRemoval,
    authSessionToken,
    phoneNumberUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, phoneNumberUpdateSession } = validated

  if (!phoneNumberUpdateSession.removal) {
    return { errorCode: "conflict" }
  }

  let phoneNumber: string

  try {
    phoneNumber = await completePhoneNumberRemoval(
      server,
      phoneNumberUpdateSession.id,
      authSession.userId
    )
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPhoneNumberRemoval,
      `failed to complete phone number removal: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPhoneNumberRemovalCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    phoneNumberUpdateSession.id,
    phoneNumber
  )

  return { values: {} }
}

async function validateActionPasswordUpdateSession(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  actionName: string,
  authSessionToken: string,
  passwordUpdateSessionToken: string
): Promise<
  | { authSession: AuthSession; passwordUpdateSession: PasswordUpdateSession }
  | {
      errorCode:
        | "invalid_auth_session_token"
        | "invalid_password_update_session_token"
        | "unexpected_error"
        | "session_mismatch"
        | "user_identity_not_verified"
    }
> {
  const validated = await validateActionAuthSession(
    server,
    requestId,
    clientIPAddress,
    actionName,
    authSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession } = validated

  let passwordUpdateSession

  try {
    passwordUpdateSession = await validatePasswordUpdateSessionToken(
      server,
      passwordUpdateSessionToken
    )
  } catch (error) {
    if (error instanceof InvalidPasswordUpdateSessionTokenError) {
      return { errorCode: "invalid_password_update_session_token" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionName,
      `failed to validate password update session: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  if (passwordUpdateSession.authSessionId !== authSession.id) {
    return { errorCode: "session_mismatch" }
  }

  if (!passwordUpdateSession.identityVerified) {
    return { errorCode: "user_identity_not_verified" }
  }

  return { authSession, passwordUpdateSession }
}

export async function confirmPasswordRemovalAction(
  server: Server,
  requestId: string,
  clientIPAddress: string,
  authSessionToken: string,
  passwordUpdateSessionToken: string
): Promise<ActionResult<"confirm_password_removal">> {
  const validated = await validateActionPasswordUpdateSession(
    server,
    requestId,
    clientIPAddress,
    actionConfirmPasswordRemoval,
    authSessionToken,
    passwordUpdateSessionToken
  )

  if ("errorCode" in validated) {
    return validated
  }

  const { authSession, passwordUpdateSession } = validated

  if (!passwordUpdateSession.removal) {
    return { errorCode: "conflict" }
  }

  let user

  try {
    user = await getUser(server, authSession.userId)
  } catch (error) {
    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasswordRemoval,
      `failed to get user: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  try {
    await completePasswordRemoval(server, passwordUpdateSession.id, authSession.userId)
  } catch (error) {
    if (error instanceof LastSigninMethodError) {
      return { errorCode: "last_signin_method" }
    }

    if (error instanceof ItemNotFoundError) {
      return { errorCode: "conflict" }
    }

    logActionInternalError(
      server,
      requestId,
      clientIPAddress,
      actionConfirmPasswordRemoval,
      `failed to complete password removal: ${String(error)}`
    )

    return { errorCode: "unexpected_error" }
  }

  logPasswordRemovalCompletedRequestEvent(
    server,
    requestId,
    clientIPAddress,
    authSession.id,
    authSession.userId,
    passwordUpdateSession.id
  )

  await sendNotificationEmail(
    server,
    requestId,
    clientIPAddress,
    actionConfirmPasswordRemoval,
    user.emailAddress,
    emailTypePasswordRemovedNotification,
    server.emails.sendPasswordRemovedEmail
  )

  return { values: {} }
}
