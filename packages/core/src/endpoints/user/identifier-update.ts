import type { AuthWrite } from "../../core/auth-database"
import type { AuthInternals } from "../../core/auth-internals"
import type { ChangedNotificationContext } from "../../core/auth-options"
import { AuthApiError, unauthenticated } from "../../http/auth-api-error"
import { checkRateLimit } from "../../http/check-rate-limit"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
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
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  flowName,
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
  emailAddressUpdateSessionToken?: string
}

/** Body of `POST /user/update-email/set-new-email-address`. */
export interface SetNewEmailAddressInput extends EmailUpdateInput {
  newEmailAddress: string
}

/** Body of `POST /user/update-email/verify`. */
export interface VerifyEmailUpdateInput extends EmailUpdateInput {
  code: string
}

/** Body of the phone update steps. */
export interface PhoneUpdateInput extends CallerInput {
  phoneNumberUpdateSessionToken?: string
}

/** Body of `POST /user/update-phone/set-new-phone-number`. */
export interface SetNewPhoneNumberInput extends PhoneUpdateInput {
  newPhoneNumber: string
}

/** Body of `POST /user/update-phone/verify`. */
export interface VerifyPhoneUpdateInput extends PhoneUpdateInput {
  code: string
}

const email = {
  kind: "emailAddress",
  verifyingAction: "email_address_update",
  signIn: "email_code_signin",
  route: "update-email",
  field: "newEmailAddress",
  purpose: "emailChange",
  taken: "emailTaken",
  alreadySet: "newEmailAddressAlreadySet",
  notSet: "newEmailAddressNotSet",
  noun: "email address",
  unset: { emailAddress: { eq: null } },
  noCode: { emailCodeHash: null, emailCodeSalt: null },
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
    await send({ emailAddress: previous, ...context })
    internals.log.info("requestEmail", {
      emailAddress: previous,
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
  taken: "phoneNumberTaken",
  alreadySet: "newPhoneNumberAlreadySet",
  notSet: "newPhoneNumberNotSet",
  noun: "phone number",
  unset: { phoneNumber: { eq: null } },
  noCode: { phoneCodeHash: null, phoneCodeSalt: null },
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
    throw new AuthApiError("invalidField")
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

  const { code, stored } = await generateCode(internals, spec.kind)
  const [set] = await internals.db.update({
    table: "verifications",
    where: { id: { eq: flow.id }, ...spec.unset },
    values: { [spec.kind]: identifier.value, ...stored }
  })
  if (!set) throw new AuthApiError("conflict")
  await sendCode(
    internals,
    identifier,
    code,
    spec.purpose,
    input.headers ?? new Headers()
  )

  return { data: undefined, status: 204 }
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

  const { code, stored } = await generateCode(internals, spec.kind)
  const [issued] = await internals.db.update({
    table: "verifications",
    where: { id: { eq: flow.id } },
    values: stored
  })
  if (!issued) throw new AuthApiError("invalidCode")
  await sendCode(
    internals,
    { kind: spec.kind, value },
    code,
    spec.purpose,
    input.headers ?? new Headers()
  )

  return { data: undefined, status: 204 }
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
  const revokeCodes: AuthWrite[] = [
    {
      update: {
        table: "verifications",
        where: { userId: { eq: user.id }, ...spec.unset },
        values: spec.noCode
      }
    },
    {
      delete: {
        table: "verifications",
        where: { userId: { eq: user.id }, verifyingAction: { eq: spec.signIn } }
      }
    }
  ]
  if (spec.kind === "emailAddress") {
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
    values: { identityVerified: false }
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
    const holder = await selectOne(internals, "users", {
      [spec.kind]: { eq: value }
    }).catch((reread: unknown) => {
      internals.log.error(`${name} restore failed`, {
        errorName: errorName(reread)
      })
      throw error
    })
    // Committed, though its reply was lost
    if (holder?.id === user.id) return [[holder]] as const
    await internals.db
      .update({
        table: "verifications",
        where: { id, identityVerified: { eq: false } },
        values: { identityVerified: true }
      })
      .catch((restore: unknown) => {
        internals.log.error(`${name} restore failed`, {
          errorName: errorName(restore)
        })
      })
    if (holder) throw new AuthApiError(spec.taken)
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

  const previous = user[spec.kind]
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

  return {
    data: updated,
    headers: clearFlowTokens(internals, [
      ACTION_TOKEN_FIELDS[spec.verifyingAction]
    ])
  }
}

const tokenProperty = (spec: UpdateSpec) => ({
  [ACTION_TOKEN_FIELDS[spec.verifyingAction]]: FLOW_TOKEN_SCHEMA
})

const refused = {
  401: {
    description:
      "`invalidCode`: no live update; `unauthenticated` when not signed in.",
    schema: "AuthError"
  },
  403: "VerificationRequired"
} as const

function startDocs(spec: UpdateSpec): AnyEndpointDocs {
  return {
    description: `Starts the update and its identity check. Continue with /user/verify/send-code and /user/verify, then set the new ${spec.noun}.`,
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
      "For an update whose identity is verified. Before that, cancel with /user/verify/cancel.",
    tag: "User",
    auth: "bearer",
    body: { type: "object", properties: tokenProperty(spec) },
    responses: {
      204: { description: "Cancelled.", setsCookie: "cleared" },
      ...refused,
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
      204: { description: "Accepted for delivery." },
      400: "InvalidField",
      ...refused,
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
      204: { description: "Accepted for delivery." },
      ...refused,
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
        setsCookie: "cleared",
        schema: "User"
      },
      400: "InvalidField",
      401: {
        description:
          "`incorrectCode` for a wrong code; `invalidCode` when the update is missing, expired or used; `unauthenticated` when not signed in.",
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

const tokenOnly = async <Input extends CallerInput>(
  request: Request,
  accepted: string[]
) => ({
  ...(await readBody<Input>(request, accepted)),
  headers: request.headers
})

/** OpenAPI metadata for `POST /user/update-email/start`. */
export const startEmailUpdateDocs = startDocs(email)

/** Start an email update. */
export const startEmailUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-email/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, email.verifyingAction)
})

/** OpenAPI metadata for `POST /user/update-email/cancel`. */
export const cancelEmailUpdateDocs = cancelDocs(email)

/** Cancel an email update. */
export const cancelEmailUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-email/cancel",
  parse: ({ request }) =>
    tokenOnly<EmailUpdateInput>(request, ["emailAddressUpdateSessionToken"]),
  run: (internals, input: EmailUpdateInput) =>
    cancelAction(internals, input, email.verifyingAction)
})

/** OpenAPI metadata for `POST /user/update-email/set-new-email-address`. */
export const setNewEmailAddressDocs = setDocs(email)

/** Set the new email address. */
export const setNewEmailAddress = defineEndpoint({
  method: "POST",
  path: "/user/update-email/set-new-email-address",
  parse: ({ request }) =>
    tokenOnly<SetNewEmailAddressInput>(request, [
      "newEmailAddress",
      "emailAddressUpdateSessionToken"
    ]),
  run: (internals, input: SetNewEmailAddressInput) =>
    setNewIdentifier(internals, input, email, input.newEmailAddress)
})

/** OpenAPI metadata for `POST /user/update-email/send-code`. */
export const sendEmailUpdateCodeDocs = sendCodeDocs(email)

/** Send an email update code. */
export const sendEmailUpdateCode = defineEndpoint({
  method: "POST",
  path: "/user/update-email/send-code",
  parse: ({ request }) =>
    tokenOnly<EmailUpdateInput>(request, ["emailAddressUpdateSessionToken"]),
  run: (internals, input: EmailUpdateInput) =>
    sendUpdateCode(internals, input, email)
})

/** OpenAPI metadata for `POST /user/update-email/verify`. */
export const verifyEmailUpdateDocs = verifyDocs(email)

/** Verify an email update. */
export const verifyEmailUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-email/verify",
  parse: ({ request }) =>
    tokenOnly<VerifyEmailUpdateInput>(request, [
      "code",
      "emailAddressUpdateSessionToken"
    ]),
  run: (internals, input: VerifyEmailUpdateInput) =>
    verifyUpdate(internals, input, email)
})

/** OpenAPI metadata for `POST /user/update-phone/start`. */
export const startPhoneUpdateDocs = startDocs(phone)

/** Start a phone update. */
export const startPhoneUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-phone/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, phone.verifyingAction)
})

/** OpenAPI metadata for `POST /user/update-phone/cancel`. */
export const cancelPhoneUpdateDocs = cancelDocs(phone)

/** Cancel a phone update. */
export const cancelPhoneUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-phone/cancel",
  parse: ({ request }) =>
    tokenOnly<PhoneUpdateInput>(request, ["phoneNumberUpdateSessionToken"]),
  run: (internals, input: PhoneUpdateInput) =>
    cancelAction(internals, input, phone.verifyingAction)
})

/** OpenAPI metadata for `POST /user/update-phone/set-new-phone-number`. */
export const setNewPhoneNumberDocs = setDocs(phone)

/** Set the new phone number. */
export const setNewPhoneNumber = defineEndpoint({
  method: "POST",
  path: "/user/update-phone/set-new-phone-number",
  parse: ({ request }) =>
    tokenOnly<SetNewPhoneNumberInput>(request, [
      "newPhoneNumber",
      "phoneNumberUpdateSessionToken"
    ]),
  run: (internals, input: SetNewPhoneNumberInput) =>
    setNewIdentifier(internals, input, phone, input.newPhoneNumber)
})

/** OpenAPI metadata for `POST /user/update-phone/send-code`. */
export const sendPhoneUpdateCodeDocs = sendCodeDocs(phone)

/** Send a phone update code. */
export const sendPhoneUpdateCode = defineEndpoint({
  method: "POST",
  path: "/user/update-phone/send-code",
  parse: ({ request }) =>
    tokenOnly<PhoneUpdateInput>(request, ["phoneNumberUpdateSessionToken"]),
  run: (internals, input: PhoneUpdateInput) =>
    sendUpdateCode(internals, input, phone)
})

/** OpenAPI metadata for `POST /user/update-phone/verify`. */
export const verifyPhoneUpdateDocs = verifyDocs(phone)

/** Verify a phone update. */
export const verifyPhoneUpdate = defineEndpoint({
  method: "POST",
  path: "/user/update-phone/verify",
  parse: ({ request }) =>
    tokenOnly<VerifyPhoneUpdateInput>(request, [
      "code",
      "phoneNumberUpdateSessionToken"
    ]),
  run: (internals, input: VerifyPhoneUpdateInput) =>
    verifyUpdate(internals, input, phone)
})
