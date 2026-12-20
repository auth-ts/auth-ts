import { AuthApiError, notFound } from "../../http/auth-api-error"
import { defineEndpoint } from "../../http/define-endpoint"
import { readValues } from "../../http/read-body"
import { selectOne } from "../../lib/select-one"
import { getProvider } from "../../oauth/providers/get-provider"
import type { EndpointDocs } from "../../openapi/endpoint-docs"
import type { CallerInput } from "../../session/authenticate"
import { FLOW_TOKEN_SCHEMA } from "../../verification-code/flow"
import {
  claimAction,
  requireVerifiedAction
} from "../../verification-code/identity"

/** Input for disconnecting one provider. */
export interface DeleteIdentityInput extends CallerInput {
  /** The identity's id, from your `identities` table. */
  id: string
  identityDeletionSessionToken?: string
}

/** OpenAPI metadata for `confirm_identity_deletion`. */
export const deleteIdentityDocs: EndpointDocs<DeleteIdentityInput, "id"> = {
  description:
    "Confirms a disconnection started with `start_identity_deletion`, once its identity is verified. One verified disconnection deletes one identity. A password is not an identity here.",
  tag: "Identities",
  auth: "bearer",
  params: { id: "The identity's id, from your `identities` table." },
  body: {
    type: "object",
    properties: { identityDeletionSessionToken: FLOW_TOKEN_SCHEMA }
  },
  responses: {
    200: { description: "Disconnected." },
    401: {
      description:
        "`invalid_identity_deletion_session_token`: no live disconnection; `invalid_auth_session_token` when not signed in.",
      schema: "AuthError"
    },
    403: "VerificationRequired",
    404: "NotFound",
    409: {
      description:
        "`last_sign_in_method`: nothing else could sign the user in; `conflict` when another request claimed the disconnection first.",
      schema: "AuthError"
    }
  }
}

/** Disconnect a provider. */
export const deleteIdentity = defineEndpoint({
  action: "confirm_identity_deletion",
  parse: ({ request, values }): DeleteIdentityInput => {
    const body = readValues<Partial<DeleteIdentityInput>>(values, [
      "id",
      "identityDeletionSessionToken"
    ])

    return { ...body, id: String(body.id ?? ""), headers: request.headers }
  },
  run: async (internals, input: DeleteIdentityInput) => {
    const { caller, user, flow } = await requireVerifiedAction(
      internals,
      input,
      "identity_deletion"
    )
    const target = {
      id: { eq: input.id },
      userId: { eq: caller.userId }
    }
    const identity = await selectOne(internals, "identities", target)
    if (!identity || identity.provider === "password") throw notFound()
    const { config } = internals
    const [others, passkey] = await Promise.all([
      internals.db.select({
        table: "identities",
        where: { userId: { eq: caller.userId } },
        limit: 100,
        orderBy: { id: "asc" }
      }),
      selectOne(internals, "passkeys", { userId: { eq: caller.userId } })
    ])
    const signsIn = others.some(
      (other) =>
        other.id !== identity.id &&
        (other.provider === "password"
          ? config.password.enabled
          : getProvider(config.providers, other.provider) !== undefined)
    )
    if (
      !signsIn &&
      !passkey &&
      !(user.email && config.email) &&
      !(user.phoneNumber && config.sms)
    ) {
      throw new AuthApiError("last_sign_in_method")
    }

    await claimAction(internals, flow.id)
    const [deleted] = await internals.db.delete({
      table: "identities",
      where: { ...target, provider: { eq: identity.provider } }
    })
    if (!deleted) throw notFound()
    internals.log.info("identityDeletionCompleted", {
      authSessionId: caller.sessionId,
      userId: caller.userId,
      identityDeletionSessionId: flow.id,
      identityId: deleted.id,
      provider: deleted.provider
    })

    return { data: undefined }
  }
})
