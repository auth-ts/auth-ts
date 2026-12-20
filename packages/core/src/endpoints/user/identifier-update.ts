import type { AuthWrite } from "../../core/auth-database"
import type { AuthInternals } from "../../core/auth-internals"
import type { ChangedNotificationContext } from "../../core/auth-options"
import { AuthApiError, unauthenticated } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import type { ParseContext } from "../../http/define-endpoint"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { resolveLocale } from "../../http/resolve-locale"
import { defer } from "../../lib/defer"
import { errorName } from "../../lib/logger"
import { selectOne } from "../../lib/select-one"
import { writeAll } from "../../lib/write-all"
import type { AnyEndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { ACTION_TOKEN_FIELDS } from "../../shared/action-token-fields"
import {
  generateCode,
  requireCode,
  sendCode,
  verifyCode
} from "../../verification-code/code"
import {
  FLOW_TOKEN_SCHEMA,
  flowName,
  invalidSessionToken,
  LOST_CLAIM
} from "../../verification-code/flow"
import type { ActionInput } from "../../verification-code/identity"
import {
  cancelAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../../verification-code/identity"
import { resolveCodeIdentifier } from "../../verification-code/resolve-code-identifier"

/** Body of the email update steps. */
export interface EmailUpdateInput extends CallerInput {
  emailUpdateSessionToken?: string
}

/** Body of `set_email_address_update_new_email_address`. */
export interface SetNewEmailInput extends EmailUpdateInput {
  newEmail: string
}

/** Body of `verify_email_address_update_new_email_address_verification_code`. */
export interface VerifyEmailUpdateInput extends EmailUpdateInput {
  code: string
}

/** Body of the phone update steps. */
export interface PhoneUpdateInput extends CallerInput {
  phoneNumberUpdateSessionToken?: string
}

/** Body of `set_phone_number_update_new_phone_number`. */
export interface SetNewPhoneNumberInput extends PhoneUpdateInput {
  newPhoneNumber: string
}

/** Body of `verify_phone_number_update_new_phone_number_verification_code`. */
export interface VerifyPhoneUpdateInput extends PhoneUpdateInput {
  code: string
}

const email = {
  kind: "email",
  verifyingAction: "email_address_update",
  signIn: "email_code_signin",
  route: "update-email",
  field: "newEmail",
  purpose: "emailChange",
  taken: "email_address_already_used",
  alreadySet: "new_email_address_already_set",
  notSet: "new_email_address_not_set",
  noun: "email address",
  unset: { email: { eq: null } },
  property: {
    type: "string",
    format: "email",
    description:
      "Lowercase; letters, digits and . _ + - before one @, a dotted domain after; at most 100 characters. Taken as sent, never modified."
  },
  failed: "emailAddressUpdateNewEmailAddressVerificationFailed",
  notify: async (
    internals: AuthInternals,
    previous: string,
    context: ChangedNotificationContext
  ) => {
    const send = internals.config.email?.sendEmailChangedNotification
    if (!send) return
    await send({ email: previous, ...context })
    internals.log.info("requestEmail", {
      email: previous,
      emailType: "emailChangedNotification"
    })
  }
} as const

const phone = {
  kind: "phoneNumber",
  verifyingAction: "phone_number_update",
  signIn: "phone_code_signin",
  route: "update-phone",
  field: "newPhoneNumber",
  purpose: "phoneChange",
  taken: "phone_number_taken",
  alreadySet: "new_phone_number_already_set",
  notSet: "new_phone_number_not_set",
  noun: "phone number",
  unset: { phoneNumber: { eq: null } },
  property: { type: "string", description: "E.164, e.g. `+15551234567`." },
  failed: "phoneNumberUpdateNewPhoneNumberVerificationFailed",
  notify: async (
    internals: AuthInternals,
    previous: string,
    context: ChangedNotificationContext
  ) => {
    const send = internals.config.sms?.sendPhoneNumberChangedNotification
    if (!send) return
    await send({ phoneNumber: previous, ...context })
    internals.log.info("requestSms", {
      phoneNumber: previous,
      smsType: "phoneNumberChangedNotification"
    })
  }
} as const

type UpdateSpec = typeof email | typeof phone

async function availableIdentifier(
  internals: AuthInternals,
  spec: UpdateSpec,
  value: unknown
) {
  if (typeof value !== "string" || value.length === 0) {
    throw new AuthApiError("invalid_field")
  }
  const identifier = resolveCodeIdentifier(internals, { [spec.kind]: value })
  if (
    await selectOne(internals, "users", {
      [spec.kind]: { eq: identifier.value }
    })
  ) {
    throw new AuthApiError(spec.taken)
  }

  return identifier
}

async function setNewIdentifier(
  internals: AuthInternals,
  input: ActionInput,
  spec: UpdateSpec,
  value: unknown
) {
  const { flow } = await requireVerifiedAction(
    internals,
    input,
    spec.verifyingAction
  )
  if (flow[spec.kind]) throw new AuthApiError(spec.alreadySet)
  const identifier = await availableIdentifier(internals, spec, value)
  await checkRateLimit(internals, "sends", `send:${identifier.value}`)

  const { code, stored } = await generateCode(internals, identifier)
  const [set] = await internals.db.update({
    table: "verifications",
    where: { id: { eq: flow.id }, ...spec.unset },
    values: { ...stored, updatedAt: new Date() }
  })
  if (!set) throw new AuthApiError("conflict")
  await sendCode(
    internals,
    identifier,
    code,
    spec.purpose,
    input.headers ?? new Headers()
  )

  return { data: undefined }
}

async function sendUpdateCode(
  internals: AuthInternals,
  input: ActionInput,
  spec: UpdateSpec
) {
  const { flow } = await requireVerifiedAction(
    internals,
    input,
    spec.verifyingAction
  )
  const value = flow[spec.kind]
  if (!value) throw new AuthApiError(spec.notSet)
  await checkRateLimit(internals, "sends", `send:${value}`)

  const identifier = { kind: spec.kind, value }
  const { code, stored } = await generateCode(internals, identifier)
  const [issued] = await internals.db.update({
    table: "verifications",
    where: { id: { eq: flow.id } },
    values: { ...stored, updatedAt: new Date() }
  })
  if (!issued) throw invalidSessionToken(flow)
  await sendCode(
    internals,
    identifier,
    code,
    spec.purpose,
    input.headers ?? new Headers()
  )

  return { data: undefined }
}

async function verifyUpdate(
  internals: AuthInternals,
  input: ActionInput & { code: string },
  spec: UpdateSpec
) {
  const headers = input.headers ?? new Headers()
  const { caller, user, flow } = await requireVerifiedAction(
    internals,
    input,
    spec.verifyingAction
  )
  const code = requireCode(input.code)
  const value = flow[spec.kind]
  if (!value) throw new AuthApiError(spec.notSet)
  const name = flowName(spec.verifyingAction)
  const tags = {
    authSessionId: caller.sessionId,
    userId: user.id,
    [`${name}SessionId`]: flow.id,
    [spec.kind]: value
  }
  const checkedCode = await verifyCode(
    internals,
    flow,
    code,
    `guess:${value}`,
    spec.failed,
    tags,
    "addressGuesses"
  )

  await availableIdentifier(internals, spec, value)
  const id = { eq: flow.id }
  const previous = user[spec.kind]
  const revokeCodes: AuthWrite[] = [
    {
      delete: {
        table: "verifications",
        where: { userId: { eq: user.id }, verifyingAction: { eq: spec.signIn } }
      }
    }
  ]
  if (previous) {
    revokeCodes.unshift({
      update: {
        table: "verifications",
        where: { userId: { eq: user.id }, [spec.kind]: { eq: previous } },
        values: { codeHash: null, codeSalt: null, updatedAt: new Date() }
      }
    })
  }
  if (spec.kind === "email") {
    revokeCodes.push({
      delete: {
        table: "verifications",
        where: {
          userId: { eq: user.id },
          verifyingAction: { eq: "password_reset" }
        }
      }
    })
  }
  const cleanup: AuthWrite[] = [
    { delete: { table: "verifications", where: { id } } },
    ...revokeCodes
  ]
  const atomic = internals.db.transaction !== undefined
  // Before claiming, so failing keeps the flow
  if (!atomic) await writeAll(internals, revokeCodes)
  const [claimed] = await internals.db.update({
    table: "verifications",
    where: { id, identityVerified: { eq: true }, ...checkedCode },
    values: { identityVerified: false, updatedAt: new Date() }
  })
  if (!claimed) throw new AuthApiError("conflict")
  const [[updated]] = await writeAll(internals, [
    {
      update: {
        table: "users",
        where: { id: { eq: user.id } },
        values: { [spec.kind]: value, updatedAt: new Date() }
      }
    },
    ...(atomic ? cleanup : [])
  ]).catch(async (error: unknown) => {
    if (await selectOne(internals, "users", { [spec.kind]: { eq: value } })) {
      throw new AuthApiError(spec.taken)
    }
    throw error
  })
  if (!updated) throw unauthenticated()
  internals.log.info(`${name}Completed`, tags)
  if (!atomic) {
    // The change stands even if these fail
    const settled = await Promise.allSettled(
      cleanup.map((write) => writeAll(internals, [write]))
    )
    for (const result of settled) {
      if (result.status === "rejected") {
        internals.log.error(`${name} cleanup failed`, {
          errorName: errorName(result.reason)
        })
      }
    }
  }

  if (previous) {
    await defer(
      internals,
      `${spec.noun} changed notification`,
      Promise.resolve().then(() =>
        spec.notify(internals, previous, {
          user: updated,
          locale: resolveLocale(
            headers.get("accept-language"),
            internals.config.localization
          ),
          headers
        })
      )
    )
  }

  return { data: updated }
}

const tokenProperty = (spec: UpdateSpec) => ({
  [ACTION_TOKEN_FIELDS[spec.verifyingAction]]: FLOW_TOKEN_SCHEMA
})

const refused = (spec: UpdateSpec) =>
  ({
    401: {
      description: `\`invalid_${spec.verifyingAction}_session_token\`: no live update; \`invalid_auth_session_token\` when not signed in.`,
      schema: "AuthError"
    },
    403: "VerificationRequired"
  }) as const

function startDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description: `Starts the update and its identity check. Continue with \`issue_identity_verification_email_code\` and \`verify_identity_verification_email_code\`, then set the new ${spec.noun}.`,
    tag: "User",
    auth: "bearer",
    responses: {
      200: {
        description:
          "Started. Carries both flow tokens and the passkey challenge.",
        setsCookie: "flow",
        schema: {
          type: "object",
          properties: {
            ...tokenProperty(spec),
            identityVerificationSessionToken: FLOW_TOKEN_SCHEMA,
            passkeyVerificationChallenge: PASSKEY_VERIFICATION_CHALLENGE_SCHEMA
          },
          required: ["passkeyVerificationChallenge"]
        }
      },
      401: "Unauthenticated",
      409: "GuestCannotReceiveCode"
    }
  }
}

function cancelDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description:
      "For an update whose identity is verified. Before that, cancel with `cancel_identity_verification`.",
    tag: "User",
    auth: "bearer",
    body: { type: "object", properties: tokenProperty(spec) },
    responses: {
      200: { description: "Cancelled." },
      ...refused(spec),
      409: LOST_CLAIM
    }
  }
}

function setDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description: `Stores the new ${spec.noun} on the update and sends it a code. It can be set once; cancel and start again to change it.`,
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: { [spec.field]: spec.property, ...tokenProperty(spec) },
      required: [spec.field]
    },
    responses: {
      200: { description: "Accepted for delivery." },
      400: "InvalidField",
      ...refused(spec),
      409: {
        description: `\`${spec.taken}\` when the ${spec.noun} belongs to an account; \`${spec.alreadySet}\` when one is already set; \`conflict\` when another request set it meanwhile.`,
        schema: "AuthError"
      },
      429: "RateLimited"
    }
  }
}

function sendCodeDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description: `Sends a new code to the new ${spec.noun}, replacing the last one.`,
    tag: "User",
    auth: "bearer",
    body: { type: "object", properties: tokenProperty(spec) },
    responses: {
      200: { description: "Accepted for delivery." },
      ...refused(spec),
      409: {
        description: `\`${spec.notSet}\`: no new ${spec.noun} is set.`,
        schema: "AuthError"
      },
      429: "RateLimited"
    }
  }
}

function verifyDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description: `Moves the account to the new ${spec.noun} and ends the update. Codes sent to the old one stop working, and the old one is told.`,
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        code: {
          type: "string",
          description: "Spaces and hyphens are ignored."
        },
        ...tokenProperty(spec)
      },
      required: ["code"]
    },
    responses: {
      200: {
        description: `The user, carrying the new ${spec.noun}.`,
        schema: "User"
      },
      400: "InvalidField",
      401: {
        description: `\`incorrect_verification_code\` for a wrong code; \`invalid_${spec.verifyingAction}_session_token\` when the update is missing, expired or used; \`invalid_auth_session_token\` when not signed in.`,
        schema: "AuthError"
      },
      403: "VerificationRequired",
      409: {
        description: `\`${spec.taken}\` when the ${spec.noun} now belongs to an account, which leaves the update open; \`${spec.notSet}\` when none is set; \`conflict\` when another request finished or cancelled the update at the same moment.`,
        schema: "AuthError"
      },
      429: "RateLimited"
    }
  }
}

const tokenOnly = <Input extends CallerInput>(
  { request, values }: ParseContext,
  accepted: string[]
) => ({ ...readValues<Input>(values, accepted), headers: request.headers })

/** OpenAPI metadata for `start_email_address_update`. */
export const startEmailUpdateDocs = startDocs(email)

/** Start an email update. */
export const startEmailUpdate = defineEndpoint({
  action: "start_email_address_update",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, email.verifyingAction)
})

/** OpenAPI metadata for `cancel_email_address_update`. */
export const cancelEmailUpdateDocs = cancelDocs(email)

/** Cancel an email update. */
export const cancelEmailUpdate = defineEndpoint({
  action: "cancel_email_address_update",
  parse: (context) =>
    tokenOnly<EmailUpdateInput>(context, ["emailUpdateSessionToken"]),
  run: (internals, input: EmailUpdateInput) =>
    cancelAction(internals, input, email.verifyingAction)
})

/** OpenAPI metadata for `set_email_address_update_new_email_address`. */
export const setNewEmailDocs = setDocs(email)

/** Set the new email address. */
export const setNewEmail = defineEndpoint({
  action: "set_email_address_update_new_email_address",
  parse: (context) =>
    tokenOnly<SetNewEmailInput>(context, [
      "newEmail",
      "emailUpdateSessionToken"
    ]),
  run: (internals, input: SetNewEmailInput) =>
    setNewIdentifier(internals, input, email, input.newEmail)
})

/** OpenAPI metadata for `send_email_address_update_new_email_address_verification_code`. */
export const sendEmailUpdateCodeDocs = sendCodeDocs(email)

/** Send an email update code. */
export const sendEmailUpdateCode = defineEndpoint({
  action: "send_email_address_update_new_email_address_verification_code",
  parse: (context) =>
    tokenOnly<EmailUpdateInput>(context, ["emailUpdateSessionToken"]),
  run: (internals, input: EmailUpdateInput) =>
    sendUpdateCode(internals, input, email)
})

/** OpenAPI metadata for `verify_email_address_update_new_email_address_verification_code`. */
export const verifyEmailUpdateDocs = verifyDocs(email)

/** Verify an email update. */
export const verifyEmailUpdate = defineEndpoint({
  action: "verify_email_address_update_new_email_address_verification_code",
  parse: (context) =>
    tokenOnly<VerifyEmailUpdateInput>(context, [
      "code",
      "emailUpdateSessionToken"
    ]),
  run: (internals, input: VerifyEmailUpdateInput) =>
    verifyUpdate(internals, input, email)
})

/** OpenAPI metadata for `start_phone_number_update`. */
export const startPhoneUpdateDocs = startDocs(phone)

/** Start a phone update. */
export const startPhoneUpdate = defineEndpoint({
  action: "start_phone_number_update",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, phone.verifyingAction)
})

/** OpenAPI metadata for `cancel_phone_number_update`. */
export const cancelPhoneUpdateDocs = cancelDocs(phone)

/** Cancel a phone update. */
export const cancelPhoneUpdate = defineEndpoint({
  action: "cancel_phone_number_update",
  parse: (context) =>
    tokenOnly<PhoneUpdateInput>(context, ["phoneNumberUpdateSessionToken"]),
  run: (internals, input: PhoneUpdateInput) =>
    cancelAction(internals, input, phone.verifyingAction)
})

/** OpenAPI metadata for `set_phone_number_update_new_phone_number`. */
export const setNewPhoneNumberDocs = setDocs(phone)

/** Set the new phone number. */
export const setNewPhoneNumber = defineEndpoint({
  action: "set_phone_number_update_new_phone_number",
  parse: (context) =>
    tokenOnly<SetNewPhoneNumberInput>(context, [
      "newPhoneNumber",
      "phoneNumberUpdateSessionToken"
    ]),
  run: (internals, input: SetNewPhoneNumberInput) =>
    setNewIdentifier(internals, input, phone, input.newPhoneNumber)
})

/** OpenAPI metadata for `send_phone_number_update_new_phone_number_verification_code`. */
export const sendPhoneUpdateCodeDocs = sendCodeDocs(phone)

/** Send a phone update code. */
export const sendPhoneUpdateCode = defineEndpoint({
  action: "send_phone_number_update_new_phone_number_verification_code",
  parse: (context) =>
    tokenOnly<PhoneUpdateInput>(context, ["phoneNumberUpdateSessionToken"]),
  run: (internals, input: PhoneUpdateInput) =>
    sendUpdateCode(internals, input, phone)
})

/** OpenAPI metadata for `verify_phone_number_update_new_phone_number_verification_code`. */
export const verifyPhoneUpdateDocs = verifyDocs(phone)

/** Verify a phone update. */
export const verifyPhoneUpdate = defineEndpoint({
  action: "verify_phone_number_update_new_phone_number_verification_code",
  parse: (context) =>
    tokenOnly<VerifyPhoneUpdateInput>(context, [
      "code",
      "phoneNumberUpdateSessionToken"
    ]),
  run: (internals, input: VerifyPhoneUpdateInput) =>
    verifyUpdate(internals, input, phone)
})
