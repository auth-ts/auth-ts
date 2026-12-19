import type { AuthPasskey, AuthUser } from "../../core/auth-database"
import type { AuthInternals } from "../../core/auth-internals"
import { AuthApiError } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readBody } from "../../http/read-body"
import { resolveLocale } from "../../http/resolve-locale"
import { defer } from "../../lib/defer"
import { insertRow } from "../../lib/insert-row"
import { selectOne } from "../../lib/select-one"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { ObjectSchemaFor } from "../../openapi/json-schema"
import { WEBAUTHN_AUTHENTICATOR_NAMES } from "../../passkey/authenticator-names"
import type { WebauthnRequestInput } from "../../passkey/webauthn"
import { parsePasskeyRegistration } from "../../passkey/webauthn"
import type { CallerInput } from "../../session/authenticate"
import { authenticateUser } from "../../session/authenticate"
import {
  clearFlowTokens,
  FLOW_TOKEN_SCHEMA,
  LOST_CLAIM
} from "../../verification-code/flow"
import {
  cancelAction,
  claimAction,
  PASSKEY_VERIFICATION_CHALLENGE_SCHEMA,
  requireVerifiedAction,
  startAction
} from "../../verification-code/identity"

const MAX_PASSKEY_COUNT = 10

/** A passkey, without its public key. */
export type Passkey = Omit<AuthPasskey, "userId" | "cosePublicKey">

/** Body of the passkey registration steps. */
export interface PasskeyRegistrationInput extends CallerInput {
  passkeyRegistrationSessionToken?: string
}

/** Body of `POST /user/passkeys/register/set-passkey-webauthn-credential`. */
export interface SetPasskeyWebauthnCredentialInput
  extends PasskeyRegistrationInput,
    WebauthnRequestInput {
  /** `credential.response.getAuthenticatorData()`, base64url. */
  webauthnAuthenticatorData: string
}

/** What setting the credential returns. */
export interface PasskeyNameSuggestion {
  /** The authenticator's product name, when known. */
  passkeyNameSuggestion: string | null
}

/** Body of `POST /user/passkeys/register/set-passkey-name`. */
export interface SetPasskeyNameInput extends PasskeyRegistrationInput {
  passkeyName: string
}

/** Body of `POST /user/passkeys/delete/start`. */
export interface StartPasskeyDeletionInput extends CallerInput {
  /** The passkey's id, from /user/passkeys. */
  passkeyId: string
}

/** Body of `POST /user/passkeys/delete/cancel`. */
export interface PasskeyDeletionInput extends CallerInput {
  passkeyDeletionSessionToken?: string
}

/** Input for deleting one passkey. */
export interface DeletePasskeyInput extends PasskeyDeletionInput {
  /** The passkey the deletion was started for. */
  id: string
}

const passkeySchema: ObjectSchemaFor<Passkey> = {
  type: "object",
  properties: {
    id: { type: "string" },
    webauthnCredentialId: {
      type: "string",
      description: "Base64url. For `excludeCredentials` and `allowCredentials`."
    },
    webauthnAuthenticatorId: {
      type: "string",
      description: "Base64url. The authenticator's AAGUID."
    },
    name: { type: "string" },
    createdAt: { type: "string", format: "date-time" }
  },
  required: [
    "id",
    "webauthnCredentialId",
    "webauthnAuthenticatorId",
    "name",
    "createdAt"
  ]
}

const registrationToken = {
  passkeyRegistrationSessionToken: FLOW_TOKEN_SCHEMA
} as const

const deletionToken = {
  type: "object",
  properties: { passkeyDeletionSessionToken: FLOW_TOKEN_SCHEMA }
} as const

const invalidToken = (noun: string) =>
  ({
    description: `\`invalidCode\`: no live ${noun}; \`unauthenticated\` when not signed in.`,
    schema: "AuthError"
  }) as const

const toPasskey = ({ userId, cosePublicKey, ...passkey }: AuthPasskey) =>
  passkey

const selectPasskeys = (internals: AuthInternals, userId: string) =>
  internals.db.select({
    table: "passkeys",
    where: { userId: { eq: userId } },
    limit: 100,
    orderBy: { createdAt: "asc" }
  })

async function requirePasskeyCapacity(
  internals: AuthInternals,
  userId: string
) {
  const passkeys = await selectPasskeys(internals, userId)
  if (passkeys.length >= MAX_PASSKEY_COUNT) {
    throw new AuthApiError("passkeyLimitReached")
  }
}

async function requireUnusedCredentialId(
  internals: AuthInternals,
  webauthnCredentialId: string
) {
  const used = await selectOne(internals, "passkeys", {
    webauthnCredentialId: { eq: webauthnCredentialId }
  })
  if (used) throw new AuthApiError("webauthnCredentialIdAlreadyUsed")
}

function notifyPasskeyChanged(
  internals: AuthInternals,
  change: "Registered" | "Deleted",
  user: AuthUser,
  passkeyName: string,
  headers: Headers
) {
  const send = internals.config.email?.[`sendPasskey${change}Notification`]
  const { emailAddress } = user
  if (!send || !emailAddress) return

  return defer(
    internals,
    `passkey ${change.toLowerCase()} notification`,
    Promise.resolve().then(async () => {
      await send({
        emailAddress,
        user,
        passkeyName,
        locale: resolveLocale(
          headers.get("accept-language"),
          internals.config.localization
        ),
        headers
      })
      internals.log.info("requestEmail", {
        emailAddress,
        emailType: `passkey${change}Notification`
      })
    })
  )
}

/** OpenAPI metadata for `GET /user/passkeys`. */
export const listPasskeysDocs: EndpointDocs<never> = {
  description:
    "Oldest first. The credential ids are what `excludeCredentials` takes when registering and `allowCredentials` when verifying identity.",
  tag: "User",
  auth: "bearer",
  responses: {
    200: {
      description: "The user's passkeys.",
      schema: { type: "array", items: passkeySchema }
    },
    401: "Unauthenticated"
  }
}

/** List the user's passkeys. */
export const listPasskeys = defineEndpoint({
  method: "GET",
  path: "/user/passkeys",
  head: true,
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: async (internals, input: CallerInput) => {
    const { caller } = await authenticateUser(internals, input)
    const passkeys = await selectPasskeys(internals, caller.userId)

    return { data: passkeys.map(toPasskey) }
  }
})

/** OpenAPI metadata for `POST /user/passkeys/register/start`. */
export const startPasskeyRegistrationDocs: EndpointDocs<CallerInput> = {
  description:
    "Starts a registration and its identity check. Continue with /user/verify or /user/verify/passkey, then set the credential and the name. A user holds at most 10 passkeys.",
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
          ...registrationToken,
          identityVerificationSessionToken: FLOW_TOKEN_SCHEMA,
          passkeyVerificationChallenge: PASSKEY_VERIFICATION_CHALLENGE_SCHEMA
        },
        required: ["passkeyVerificationChallenge"]
      }
    },
    401: "Unauthenticated",
    409: {
      description:
        "`passkeyLimitReached` at 10 passkeys; `guestCannotReceiveCode` for a guest.",
      schema: "AuthError"
    }
  }
}

/** Start registering a passkey. */
export const startPasskeyRegistration = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/register/start",
  parse: ({ request }): CallerInput => ({ headers: request.headers }),
  run: (internals, input: CallerInput) =>
    startAction(internals, input, "passkey_registration", async (userId) => {
      await requirePasskeyCapacity(internals, userId)
      return {}
    })
})

/** OpenAPI metadata for `POST /user/passkeys/register/cancel`. */
export const cancelPasskeyRegistrationDocs: EndpointDocs<PasskeyRegistrationInput> =
  {
    description:
      "For a registration whose identity is verified. Before that, cancel with /user/verify/cancel.",
    tag: "User",
    auth: "bearer",
    body: { type: "object", properties: registrationToken },
    responses: {
      204: { description: "Cancelled.", setsCookie: "cleared" },
      401: "Unauthenticated",
      403: "VerificationRequired",
      409: LOST_CLAIM
    }
  }

/** Cancel registering a passkey. */
export const cancelPasskeyRegistration = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/register/cancel",
  parse: async ({ request }): Promise<PasskeyRegistrationInput> => {
    const body = await readBody<PasskeyRegistrationInput>(request, [
      "passkeyRegistrationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: PasskeyRegistrationInput) =>
    cancelAction(internals, input, "passkey_registration")
})

/** OpenAPI metadata for `POST /user/passkeys/register/set-passkey-webauthn-credential`. */
export const setPasskeyWebauthnCredentialDocs: EndpointDocs<SetPasskeyWebauthnCredentialInput> =
  {
    description:
      "Stores the new credential on the registration, once. Create it with `navigator.credentials.create`, user verification required, and send `credential.response.getAuthenticatorData()`. No challenge or attestation is checked: identity was verified first.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        webauthnAuthenticatorData: {
          type: "string",
          description:
            "`credential.response.getAuthenticatorData()`, base64url."
        },
        ...registrationToken
      },
      required: ["webauthnAuthenticatorData"]
    },
    responses: {
      200: {
        description: "Stored. Continue with the name.",
        schema: {
          type: "object",
          properties: {
            passkeyNameSuggestion: {
              oneOf: [{ type: "string" }, { type: "null" }],
              description:
                "The authenticator's product name, when it is a known one."
            }
          },
          required: ["passkeyNameSuggestion"]
        }
      },
      400: {
        description:
          "`invalidWebauthnAuthenticatorData` when it is malformed, carries no credential, is for another RP ID, or the user was not present and verified; `invalidOrUnsupportedPublicKey` unless the key is Ed25519, ES256 or 2048-bit RS256; `invalidField` when it is not base64url.",
        schema: "AuthError"
      },
      401: invalidToken("registration"),
      403: "VerificationRequired",
      409: {
        description:
          "`webauthnCredentialAlreadySet` when this registration holds a credential; `webauthnCredentialIdAlreadyUsed` when a passkey has that credential id; `conflict` when another request set one first.",
        schema: "AuthError"
      }
    }
  }

/** Set the passkey's credential. */
export const setPasskeyWebauthnCredential = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/register/set-passkey-webauthn-credential",
  parse: async ({ request }): Promise<SetPasskeyWebauthnCredentialInput> => {
    const body = await readBody<SetPasskeyWebauthnCredentialInput>(request, [
      "webauthnAuthenticatorData",
      "passkeyRegistrationSessionToken"
    ])

    return { ...body, headers: request.headers, requestURL: request.url }
  },
  run: async (internals, input: SetPasskeyWebauthnCredentialInput) => {
    const { flow } = await requireVerifiedAction(
      internals,
      input,
      "passkey_registration"
    )
    if (flow.passkeyWebauthnCredentialId) {
      throw new AuthApiError("webauthnCredentialAlreadySet")
    }
    const credential = await parsePasskeyRegistration(internals, input)
    await requireUnusedCredentialId(
      internals,
      credential.passkeyWebauthnCredentialId
    )

    const [set] = await internals.db.update({
      table: "verifications",
      where: {
        id: { eq: flow.id },
        passkeyWebauthnCredentialId: { eq: null },
        passkeyCosePublicKey: { eq: null },
        passkeyWebauthnAuthenticatorId: { eq: null }
      },
      values: credential
    })
    if (!set) throw new AuthApiError("conflict")

    const data: PasskeyNameSuggestion = {
      passkeyNameSuggestion:
        WEBAUTHN_AUTHENTICATOR_NAMES[
          credential.passkeyWebauthnAuthenticatorId
        ] ?? null
    }
    return { data }
  }
})

/** OpenAPI metadata for `POST /user/passkeys/register/set-passkey-name`. */
export const setPasskeyNameDocs: EndpointDocs<SetPasskeyNameInput> = {
  description:
    "Names the credential and completes the registration: the passkey can sign in from here on.",
  tag: "User",
  auth: "bearer",
  body: {
    type: "object",
    properties: {
      passkeyName: {
        type: "string",
        description:
          '1 to 50 printable ASCII characters, no `"`, no space at either end.'
      },
      ...registrationToken
    },
    required: ["passkeyName"]
  },
  responses: {
    200: {
      description: "Registered.",
      setsCookie: "cleared",
      schema: passkeySchema
    },
    400: {
      description: "`invalidPasskeyName`.",
      schema: "AuthError"
    },
    401: invalidToken("registration"),
    403: "VerificationRequired",
    409: {
      description:
        "`webauthnCredentialNotSet` before the credential is set; `passkeyLimitReached` at 10 passkeys; `webauthnCredentialIdAlreadyUsed` or `conflict` when the credential was registered meanwhile; `conflict` when another request finished or cancelled the registration at the same moment.",
      schema: "AuthError"
    }
  }
}

/** Name the passkey. */
export const setPasskeyName = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/register/set-passkey-name",
  parse: async ({ request }): Promise<SetPasskeyNameInput> => {
    const body = await readBody<SetPasskeyNameInput>(request, [
      "passkeyName",
      "passkeyRegistrationSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: async (internals, input: SetPasskeyNameInput) => {
    const headers = input.headers ?? new Headers()
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "passkey_registration"
    )
    const {
      passkeyWebauthnCredentialId: webauthnCredentialId,
      passkeyCosePublicKey: cosePublicKey,
      passkeyWebauthnAuthenticatorId: webauthnAuthenticatorId
    } = flow
    if (!webauthnCredentialId || !cosePublicKey || !webauthnAuthenticatorId) {
      throw new AuthApiError("webauthnCredentialNotSet")
    }
    const name = input.passkeyName
    if (
      typeof name !== "string" ||
      !/^[!#-~]([ !#-~]{0,48}[!#-~])?$/.test(name)
    ) {
      throw new AuthApiError("invalidPasskeyName")
    }
    await requirePasskeyCapacity(internals, caller.userId)
    await requireUnusedCredentialId(internals, webauthnCredentialId)

    await claimAction(internals, flow.id)
    const passkey = await insertRow(internals, "passkeys", {
      userId: caller.userId,
      webauthnCredentialId,
      webauthnAuthenticatorId,
      cosePublicKey,
      name
    }).catch(async (error) => {
      await requireUnusedCredentialId(internals, webauthnCredentialId)
      throw error
    })
    const stored = await selectPasskeys(internals, caller.userId)
    const kept = stored
      .sort(
        (left, right) =>
          left.createdAt.getTime() - right.createdAt.getTime() ||
          (left.id < right.id ? -1 : 1)
      )
      .slice(0, MAX_PASSKEY_COUNT)
    if (!kept.some((row) => row.id === passkey.id)) {
      await internals.db.delete({
        table: "passkeys",
        where: { id: { eq: passkey.id } }
      })
      throw new AuthApiError("passkeyLimitReached")
    }
    internals.log.info("passkeyRegistrationCompleted", {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      passkeyRegistrationSessionId: flow.id,
      passkeyId: passkey.id
    })
    await notifyPasskeyChanged(internals, "Registered", user, name, headers)

    return {
      data: toPasskey(passkey),
      headers: clearFlowTokens(internals, ["passkeyRegistrationSessionToken"])
    }
  }
})

/** OpenAPI metadata for `POST /user/passkeys/delete/start`. */
export const startPasskeyDeletionDocs: EndpointDocs<StartPasskeyDeletionInput> =
  {
    description:
      "Starts deleting one passkey and its identity check. Continue with /user/verify or /user/verify/passkey, then DELETE /user/passkeys/{id}.",
    tag: "User",
    auth: "bearer",
    body: {
      type: "object",
      properties: {
        passkeyId: { type: "string", description: "From /user/passkeys." }
      },
      required: ["passkeyId"]
    },
    responses: {
      200: {
        description:
          "Started. Carries both flow tokens and the passkey challenge.",
        setsCookie: "flow",
        schema: {
          type: "object",
          properties: {
            passkeyDeletionSessionToken: FLOW_TOKEN_SCHEMA,
            identityVerificationSessionToken: FLOW_TOKEN_SCHEMA,
            passkeyVerificationChallenge: PASSKEY_VERIFICATION_CHALLENGE_SCHEMA
          },
          required: ["passkeyVerificationChallenge"]
        }
      },
      401: "Unauthenticated",
      404: {
        description: "`passkeyNotFound`: the user has no such passkey.",
        schema: "AuthError"
      },
      409: "GuestCannotReceiveCode"
    }
  }

/** Start deleting a passkey. */
export const startPasskeyDeletion = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/delete/start",
  parse: async ({ request }): Promise<StartPasskeyDeletionInput> => {
    const body = await readBody<StartPasskeyDeletionInput>(request, [
      "passkeyId"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: StartPasskeyDeletionInput) =>
    startAction(internals, input, "passkey_deletion", async (userId) => {
      const passkey =
        typeof input.passkeyId === "string"
          ? await selectOne(internals, "passkeys", {
              id: { eq: input.passkeyId },
              userId: { eq: userId }
            })
          : null
      if (!passkey) throw new AuthApiError("passkeyNotFound")

      return { passkeyId: passkey.id }
    })
})

/** OpenAPI metadata for `POST /user/passkeys/delete/cancel`. */
export const cancelPasskeyDeletionDocs: EndpointDocs<PasskeyDeletionInput> = {
  description:
    "For a deletion whose identity is verified. Before that, cancel with /user/verify/cancel.",
  tag: "User",
  auth: "bearer",
  body: deletionToken,
  responses: {
    204: { description: "Cancelled.", setsCookie: "cleared" },
    401: "Unauthenticated",
    403: "VerificationRequired"
  }
}

/** Cancel deleting a passkey. */
export const cancelPasskeyDeletion = defineEndpoint({
  method: "POST",
  path: "/user/passkeys/delete/cancel",
  parse: async ({ request }): Promise<PasskeyDeletionInput> => {
    const body = await readBody<PasskeyDeletionInput>(request, [
      "passkeyDeletionSessionToken"
    ])

    return { ...body, headers: request.headers }
  },
  run: (internals, input: PasskeyDeletionInput) =>
    cancelAction(internals, input, "passkey_deletion")
})

/** OpenAPI metadata for `DELETE /user/passkeys/$id`. */
export const deletePasskeyDocs: EndpointDocs<DeletePasskeyInput, "id"> = {
  description:
    "Confirms a deletion started with /user/passkeys/delete/start, once its identity is verified. Only 204 means deleted.",
  tag: "User",
  auth: "bearer",
  params: { id: "The passkey the deletion was started for." },
  body: deletionToken,
  responses: {
    204: { description: "Deleted.", setsCookie: "cleared" },
    401: invalidToken("deletion"),
    403: "VerificationRequired",
    404: {
      description:
        "`passkeyNotFound`: the deletion was started for another passkey.",
      schema: "AuthError"
    },
    409: {
      description:
        "`conflict`: the passkey is already gone, or another request finished or cancelled the deletion at the same moment.",
      schema: "AuthError"
    }
  }
}

/** Delete a passkey. */
export const deletePasskey = defineEndpoint({
  method: "DELETE",
  path: "/user/passkeys/$id",
  parse: async ({ request, params }): Promise<DeletePasskeyInput> => {
    const body = await readBody<PasskeyDeletionInput>(request, [
      "passkeyDeletionSessionToken"
    ])

    return { ...body, id: params.id ?? "", headers: request.headers }
  },
  run: async (internals, input: DeletePasskeyInput) => {
    const headers = input.headers ?? new Headers()
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "passkey_deletion"
    )
    if (!flow.passkeyId || flow.passkeyId !== input.id) {
      throw new AuthApiError("passkeyNotFound")
    }

    await claimAction(internals, flow.id)
    const [deleted] = await internals.db.delete({
      table: "passkeys",
      where: { id: { eq: flow.passkeyId }, userId: { eq: caller.userId } }
    })
    if (!deleted) throw new AuthApiError("conflict")
    await internals.db.delete({
      table: "verifications",
      where: { passkeyId: { eq: deleted.id } }
    })
    internals.log.info("passkeyDeletionCompleted", {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      passkeyDeletionSessionId: flow.id,
      passkeyId: deleted.id
    })
    await notifyPasskeyChanged(
      internals,
      "Deleted",
      user,
      deleted.name,
      headers
    )

    return {
      data: undefined,
      status: 204,
      headers: clearFlowTokens(internals, ["passkeyDeletionSessionToken"])
    }
  }
})
