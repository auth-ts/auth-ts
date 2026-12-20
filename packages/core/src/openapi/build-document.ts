import type { AuthConfig } from "../core/auth-config"
import type { EndpointRegistry } from "../core/endpoint-registry"
import { endpointRegistry } from "../core/endpoint-registry"
import type { AnyEndpoint } from "../http/define-endpoint"
import { requirementMet } from "../http/endpoint-requirement"
import { joinBasePath } from "../shared/base-path"
import { SESSION_TRANSPORT_HEADER } from "../shared/session-transport"
import { componentResponses, componentSchemas } from "./components"
import type { AnyEndpointDocs, EndpointResponse } from "./endpoint-docs"
import { endpointDocs, summaries } from "./endpoint-docs-registry"
import type {
  ComponentName,
  ComponentResponseName,
  JsonSchema
} from "./json-schema"

/** The OpenAPI 3.1 document this server serves. */
export interface OpenAPIDocument {
  openapi: "3.1.1"
  info: { title: string; version: string; description: string }
  servers: Array<{ url: string }>
  tags: Array<{ name: string }>
  paths: Record<string, Record<string, unknown>>
  components: Record<string, unknown>
}

const TAG_ORDER = [
  "Actions",
  "Sign in",
  "Session",
  "User",
  "Users",
  "Identities",
  "Discovery"
] as const

const REFRESH_COOKIE = "cookieAuth"
const BEARER = "bearerAuth"
const SESSION_BEARER = "sessionBearerAuth"

function expand(schema: JsonSchema | ComponentName): JsonSchema {
  if (typeof schema === "string")
    return { $ref: `#/components/schemas/${schema}` }
  if (!schema.properties && !schema.items && !schema.oneOf) return schema

  const properties =
    schema.properties &&
    Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [
        key,
        expand(value)
      ])
    )

  return {
    ...schema,
    ...(schema.oneOf ? { oneOf: schema.oneOf.map(expand) } : {}),
    ...(properties ? { properties } : {}),
    ...(schema.items ? { items: expand(schema.items) } : {})
  }
}

function pathParameters(
  path: string,
  docs: AnyEndpointDocs,
  providers?: string[]
) {
  return path
    .split("/")
    .filter((segment) => segment.startsWith("$"))
    .map((segment) => segment.slice(1))
    .map((name) => ({
      name,
      in: "path",
      required: true,
      description: docs.params?.[name],
      schema: paramSchema(name, providers)
    }))
}

function paramSchema(name: string, providers?: string[]): JsonSchema {
  return name === "provider" && providers?.length
    ? { type: "string", enum: providers }
    : { type: "string" }
}

function userSchema(config?: AuthConfig) {
  const declared = Object.entries(config?.user.additionalFields ?? {})
  if (declared.length === 0) return componentSchemas.User

  const base = componentSchemas.User
  return {
    ...base,
    properties: {
      ...base.properties,
      ...Object.fromEntries(
        declared.map(([field, kind]) => [
          field,
          { oneOf: [{ type: kind }, { type: "null" }] } satisfies JsonSchema
        ])
      )
    }
  }
}

function bodySchema(docs: AnyEndpointDocs, config?: AuthConfig): JsonSchema {
  const params = Object.entries(docs.params ?? {})
  const body: JsonSchema = params.length
    ? {
        ...docs.body,
        type: "object",
        properties: {
          ...Object.fromEntries(
            params.map(([name, description]) => [
              name,
              {
                ...paramSchema(name, config && Object.keys(config.providers)),
                description
              }
            ])
          ),
          ...docs.body?.properties
        },
        required: [
          ...params.map(([name]) => name),
          ...(docs.body?.required ?? [])
        ]
      }
    : (docs.body ?? { type: "object" })
  const declared = Object.entries(config?.user.additionalFields ?? {})
  if (!docs.additionalFields || declared.length === 0) return body

  const fields = Object.fromEntries(
    declared.map(([field, type]) => [field, { type } satisfies JsonSchema])
  )
  return {
    ...body,
    properties: {
      ...body.properties,
      ...(docs.additionalFields === "flat"
        ? fields
        : {
            additionalFields: {
              type: "object",
              properties: fields,
              additionalProperties: false
            }
          })
    }
  }
}

function cookieDescription(
  kind: NonNullable<EndpointResponse["setsCookie"]>,
  name: string
) {
  switch (kind) {
    case "refresh":
      return `Writes \`${name}.<userId>.<sessionId>\` and the active cookie \`${name}\`, both holding the new session, HttpOnly and SameSite=Lax. Clears the cookies of the sessions it replaces.`
    case "renewed":
      return `Reads the active cookie \`${name}\`. Re-sends the answered session's \`${name}.<userId>.<sessionId>\`, which renews its lifetime, and re-sends \`${name}\` when the session records a use. If the active session has ended, clears its cookies and makes the most recently used live session active, or clears \`${name}\` when none is left. Clears the cookies of other sessions found ended.`
    case "signedOut":
      return `Clears every \`${name}.<userId>.<sessionId>\` cookie of the users signed out. If the active user is one of them, sets the active cookie \`${name}\` to the most recently used user left, or clears it.`
    case "switched":
      return `Sets the active cookie \`${name}\` to the user's session and re-sends that session's \`${name}.<userId>.<sessionId>\`. Both lifetimes renew.`
    case "accounts":
      return `Writes \`${name}\` for the added account beside the others.`
    case "state":
      return "Writes the OAuth state cookie, HttpOnly and SameSite=Lax."
    case "flow":
      return "Writes each flow token as a cookie for an hour: HttpOnly, SameSite=Lax, Path=/ and `__Host-` prefixed over HTTPS. Bearer transport gets them in the body instead. Ending a flow leaves its cookie, which then no longer works."
  }
}

function responseObject(
  response: EndpointResponse | ComponentResponseName,
  config?: AuthConfig
) {
  if (typeof response === "string") return componentResponses[response]

  const content = response.redirect
    ? undefined
    : response.contentType === "text/html"
      ? { "text/html": { schema: { type: "string" } } }
      : response.schema
        ? { "application/json": { schema: expand(response.schema) } }
        : undefined

  const headers = {
    ...(response.setsCookie
      ? {
          "Set-Cookie": {
            schema: { type: "string" },
            description: cookieDescription(
              response.setsCookie,
              config?.cookie.name ?? "auth-ts.refresh"
            )
          }
        }
      : {}),
    ...(response.redirect
      ? { Location: { schema: { type: "string", format: "uri" } } }
      : {})
  }

  return {
    description: response.description,
    ...(content ? { content } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {})
  }
}

function security(auth: AnyEndpointDocs["auth"]) {
  return auth === "none"
    ? []
    : auth === "session"
      ? [{ [REFRESH_COOKIE]: [] }, { [SESSION_BEARER]: [] }]
      : auth === "cookie"
        ? [{ [REFRESH_COOKIE]: [] }]
        : [{ [BEARER]: [] }]
}

const TRANSPORT_PARAMETER = {
  name: SESSION_TRANSPORT_HEADER,
  in: "header",
  required: false,
  schema: { type: "string", enum: ["cookie", "bearer"], default: "cookie" },
  description:
    "Bearer transport ignores cookies. Native sign-in returns a session credential; other authenticated actions still require an access JWT."
}

function routeOperation(
  name: keyof EndpointRegistry,
  path: string,
  docs: AnyEndpointDocs,
  config?: AuthConfig
) {
  const responses: Record<string, unknown> = {}
  for (const [status, response] of Object.entries(docs.responses)) {
    if (response !== undefined)
      responses[status] = responseObject(response, config)
  }
  responses["405"] = componentResponses.MethodNotAllowed
  responses["429"] ??= componentResponses.RateLimited
  responses["500"] = componentResponses.InternalError

  return {
    operationId: name,
    summary: summaries[name],
    description: docs.description,
    tags: [docs.tag],
    security: security(docs.auth),
    parameters: [
      TRANSPORT_PARAMETER,
      ...pathParameters(path, docs, config && Object.keys(config.providers)),
      ...Object.entries(docs.query ?? {}).map(([name, schema]) => ({
        name,
        in: "query",
        schema
      }))
    ],
    responses
  }
}

function responseLines(docs: AnyEndpointDocs, config?: AuthConfig) {
  return Object.entries(docs.responses).flatMap(([status, response]) =>
    response === undefined
      ? []
      : typeof response === "string"
        ? [`- ${status}: ${componentResponses[response].description}`]
        : [
            [
              `- ${status}: ${response.description}`,
              ...(typeof response.schema === "string"
                ? [`\`values\` is a \`${response.schema}\`.`]
                : []),
              ...(response.setsCookie
                ? [
                    cookieDescription(
                      response.setsCookie,
                      config?.cookie.name ?? "auth-ts.refresh"
                    )
                  ]
                : [])
            ].join(" ")
          ]
  )
}

function actionSchema(
  name: keyof EndpointRegistry,
  action: string,
  docs: AnyEndpointDocs,
  config?: AuthConfig
) {
  return {
    type: "object",
    title: action,
    description: [
      `${summaries[name]}. Called as \`${name}\`.`,
      ...(docs.description ? [docs.description] : []),
      ...responseLines(docs, config)
    ].join("\n\n"),
    properties: {
      action: { type: "string", enum: [action] },
      values: expand(bodySchema(docs, config))
    },
    required: ["action", "values"],
    additionalProperties: false
  }
}

function actionOperation(
  actions: Array<{
    name: keyof EndpointRegistry
    action: string
    docs: AnyEndpointDocs
  }>
) {
  const responses: Record<string, unknown> = {
    200: {
      description:
        "The action succeeded. `values` is the action's result: an object, or an array or `null` where the action says so.",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              requestId: {
                type: "string",
                description: "Names this request in the server's logs."
              },
              values: {
                anyOf: [
                  ...new Map(
                    actions.flatMap(({ docs }) => {
                      const success = docs.responses[200]
                      if (typeof success !== "object" || !success.schema)
                        return []
                      const schema = expand(success.schema)
                      return [[JSON.stringify(schema), schema] as const]
                    })
                  ).values()
                ]
              }
            },
            required: ["requestId", "values"]
          }
        }
      },
      headers: {
        "Set-Cookie": {
          schema: { type: "string" },
          description:
            "Written by the actions that say so. Bearer transport gets no cookies."
        }
      }
    }
  }
  const statuses = new Set(
    actions.flatMap(({ docs }) => Object.keys(docs.responses))
  )
  for (const status of [...statuses, "403", "404", "413", "415"].sort()) {
    if (status === "200") continue
    responses[status] ??= {
      description: "See the action for when.",
      content: {
        "application/json": {
          schema: { $ref: "#/components/schemas/AuthError" }
        }
      }
    }
  }
  responses["405"] = componentResponses.MethodNotAllowed
  responses["429"] = componentResponses.RateLimited
  responses["500"] = componentResponses.InternalError

  return {
    operationId: "action",
    summary: "Run an action",
    description:
      "Every operation except the routes. The body names the action and carries its values.",
    tags: ["Actions"],
    security: [
      {},
      { [BEARER]: [] },
      { [SESSION_BEARER]: [] },
      { [REFRESH_COOKIE]: [] }
    ],
    parameters: [TRANSPORT_PARAMETER],
    requestBody: {
      required: true,
      content: {
        "application/json": {
          schema: {
            oneOf: actions.map(({ action }) => ({
              $ref: `#/components/schemas/${action}`
            })),
            discriminator: {
              propertyName: "action",
              mapping: Object.fromEntries(
                actions.map(({ action }) => [
                  action,
                  `#/components/schemas/${action}`
                ])
              )
            }
          }
        }
      }
    },
    responses
  }
}

/**
 * Builds the OpenAPI document for this server.
 *
 * Without a config it describes the library: every feature on, every provider
 * offered, a relative `servers` entry, and no database or signing key needed.
 * With a config it drops the actions and routes that config would leave
 * unknown, narrows `provider` to the configured providers, and adds the
 * declared additional fields to the user and to the values that take them.
 */
export function buildOpenAPIDocument(config?: AuthConfig): OpenAPIDocument {
  const basePath = config?.basePath ?? "/api/auth"
  const paths: Record<string, Record<string, unknown>> = {}
  const actions: Parameters<typeof actionOperation>[0] = []

  for (const [name, endpoint] of Object.entries(endpointRegistry) as Array<
    [keyof EndpointRegistry, AnyEndpoint]
  >) {
    const docs = endpointDocs[name]
    if (
      endpoint.requires &&
      config &&
      !requirementMet(config, endpoint.requires)
    )
      continue

    if ("action" in endpoint) {
      for (const action of [endpoint.action].flat())
        actions.push({ name, action, docs })
      continue
    }

    // The server URL already carries the mount.
    paths[endpoint.path.replace(/\$(\w+)/g, "{$1}")] = {
      get: routeOperation(name, endpoint.path, docs, config)
    }
  }

  return {
    openapi: "3.1.1",
    info: {
      title: "auth.ts",
      version: "0.1.0",
      description:
        "Every operation is a `POST /action` whose body names the action and carries its `values`. A success answers 200 with `{ requestId, values }`; a failure answers its HTTP status with `{ requestId, errorCode }`. Browser sign-in sets an HttpOnly refresh cookie. Explicit bearer transport returns a native session credential. `get_access_token` exchanges the session for an access JWT. `GET /callback/{provider}` answers a top-level navigation with a redirect, so it is not something to fetch."
    },
    servers: [{ url: (config?.baseURL ?? "") + joinBasePath(basePath, "") }],
    tags: TAG_ORDER.map((name) => ({ name })),
    paths: { "/action": { post: actionOperation(actions) }, ...paths },
    components: {
      schemas: {
        ...Object.fromEntries(
          Object.entries(componentSchemas).map(([name, schema]) => [
            name,
            expand(schema)
          ])
        ),
        User: expand(userSchema(config)),
        ...Object.fromEntries(
          actions.map(({ name, action, docs }) => [
            action,
            actionSchema(name, action, docs, config)
          ])
        )
      },
      responses: componentResponses,
      securitySchemes: {
        [SESSION_BEARER]: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "Opaque session",
          description:
            "Native session credential for `get_access_token` with X-Auth-Transport: bearer. Access JWTs cannot renew sessions."
        },
        [BEARER]: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "An access token from `get_access_token`."
        },
        [REFRESH_COOKIE]: {
          type: "apiKey",
          in: "cookie",
          name: config?.cookie.name ?? "auth-ts.refresh",
          description:
            "Set by the server, HttpOnly, host-only and `__Host-` prefixed over HTTPS. A browser sends it automatically; a playground cannot set it."
        }
      }
    }
  }
}
