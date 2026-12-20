import { describe, expect, it } from "vitest"
import { endpointRegistry } from "../../src/core/endpoint-registry"
import type { AnyEndpoint } from "../../src/http/define-endpoint"
import { buildOpenAPIDocument } from "../../src/openapi/build-document"
import { ERROR_CODES } from "../../src/openapi/components"
import { endpointDocs } from "../../src/openapi/endpoint-docs-registry"
import type { JsonSchema } from "../../src/openapi/json-schema"
import { createTestServer } from "../helpers/create-test-server"
import {
  action,
  readRefreshCookie,
  refreshCookieFor,
  valuesOf
} from "../helpers/request"
import { required } from "../helpers/required"

const reference = buildOpenAPIDocument()

function refs(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(refs)
  if (value === null || typeof value !== "object") return []

  return Object.entries(value).flatMap(([key, nested]) =>
    key === "$ref" && typeof nested === "string" ? [nested] : refs(nested)
  )
}

type DocumentedResponse = {
  headers?: Record<string, { description?: string }>
}

function responsesOf(path: string, method: string) {
  const paths = reference.paths as Record<
    string,
    Record<string, { responses: Record<string, DocumentedResponse> }>
  >

  return paths[path]?.[method]?.responses ?? {}
}

type ActionSchema = JsonSchema & {
  title: string
  description: string
  properties: { action: JsonSchema; values: JsonSchema }
}

type ActionOperation = {
  requestBody: {
    required: boolean
    content: {
      "application/json": {
        schema: {
          oneOf: Array<{ $ref: string }>
          discriminator: {
            propertyName: string
            mapping: Record<string, string>
          }
        }
      }
    }
  }
}

function actionSchemas(document: typeof reference) {
  return Object.fromEntries(
    Object.entries(
      document.components.schemas as Record<string, ActionSchema>
    ).filter(([, schema]) => schema.properties?.action !== undefined)
  )
}

function actionSchema(name: string, document = reference) {
  return required(actionSchemas(document)[name], `${name} schema`)
}

function actionOperation(document: typeof reference) {
  return required(
    document.paths["/action"]?.post as ActionOperation | undefined,
    "action operation"
  )
}

const registry = Object.entries(endpointRegistry) as Array<
  [string, AnyEndpoint]
>
const routes = registry.flatMap(([name, endpoint]) =>
  "path" in endpoint ? [{ name, endpoint }] : []
)
const actions = registry.flatMap(([name, endpoint]) =>
  "action" in endpoint
    ? [endpoint.action].flat().map((action) => ({ name, action }))
    : []
)

describe("buildOpenAPIDocument", () => {
  it("describes required provider metadata as nullable", () => {
    const schemas = reference.components.schemas as Record<string, JsonSchema>
    const provider = required(schemas.ProviderToken, "provider schema")
    expect(provider.required).toEqual(["token", "expiresAt", "scope"])
    expect(provider.properties?.expiresAt).toMatchObject({
      oneOf: [{ type: "string", format: "date-time" }, { type: "null" }]
    })
    expect(provider.properties?.scope).toMatchObject({
      oneOf: [{ type: "string" }, { type: "null" }]
    })
    expect(provider.properties?.token).toEqual({ type: "string" })
  })

  it("describes nullable user properties without making them required", () => {
    const schemas = reference.components.schemas as Record<string, JsonSchema>
    const user = required(schemas.User, "user schema")
    expect(user.required).toEqual(["id", "type", "createdAt", "updatedAt"])
    for (const field of [
      "email",
      "phoneNumber",
      "username",
      "displayUsername",
      "name",
      "image",
      "primaryUserId"
    ]) {
      expect(user.properties?.[field]).toMatchObject({
        oneOf: [{ type: "string" }, { type: "null" }]
      })
    }
    expect(user.properties?.email).toMatchObject({
      oneOf: [{ type: "string", format: "email" }, { type: "null" }]
    })
    expect(user.properties?.type).toEqual({
      type: "string",
      enum: ["user", "guest", "admin"]
    })
    expect(user.properties?.createdAt).toEqual({
      type: "string",
      format: "date-time"
    })
  })

  it("requires exactly one of email and username on password sign-in", () => {
    const schema = actionSchema("sign_in").properties.values
    const accepts = (values: object) =>
      (schema.required ?? []).every((key) => key in values) &&
      (schema.oneOf ?? []).filter(
        (option) =>
          typeof option !== "string" &&
          (option.required ?? []).every((key) => key in values)
      ).length === 1

    expect(accepts({ email: "a@b.c", password: "p" })).toBe(true)
    expect(accepts({ username: "ada", password: "p" })).toBe(true)
    expect(accepts({ password: "p" })).toBe(false)
    expect(accepts({ email: "a@b.c", username: "ada", password: "p" })).toBe(
      false
    )
  })

  it("describes every action and route when nothing is configured away", () => {
    expect(Object.keys(reference.paths).sort()).toEqual(
      [
        "/action",
        ...routes.map(({ endpoint }) =>
          "path" in endpoint ? endpoint.path.replace(/\$(\w+)/g, "{$1}") : ""
        )
      ].sort()
    )
    expect(Object.keys(actionSchemas(reference)).sort()).toEqual(
      actions.map(({ action }) => action).sort()
    )
  })

  it("serves every action from one POST, discriminated on its name", () => {
    const { requestBody } = actionOperation(reference)
    const { oneOf, discriminator } =
      requestBody.content["application/json"].schema

    expect(Object.keys(reference.paths["/action"] ?? {})).toEqual(["post"])
    expect(requestBody.required).toBe(true)
    expect(oneOf.map(({ $ref }) => $ref).sort()).toEqual(
      actions.map(({ action }) => `#/components/schemas/${action}`).sort()
    )
    expect(discriminator.propertyName).toBe("action")
    for (const { name, action } of actions) {
      const schema = actionSchema(action)
      expect(discriminator.mapping[action]).toBe(
        `#/components/schemas/${action}`
      )
      expect(schema.title).toBe(action)
      expect(schema.properties.action).toEqual({
        type: "string",
        enum: [action]
      })
      expect(schema.required).toEqual(["action", "values"])
      expect(schema.additionalProperties).toBe(false)
      expect(schema.description).toContain(`Called as \`${name}\``)
    }
  })

  it("puts each route at the path its endpoint declares", () => {
    for (const { name, endpoint } of routes) {
      if (!("path" in endpoint)) continue
      const item = reference.paths[
        endpoint.path.replace(/\$(\w+)/g, "{$1}")
      ] as Record<string, { operationId: string }>

      expect(Object.keys(item)).toEqual(["get"])
      expect(item.get?.operationId).toBe(name)
    }
  })

  it("documents exactly the path parameters each route has", () => {
    for (const { name, endpoint } of routes) {
      if (!("path" in endpoint)) continue
      const declared = endpoint.path
        .split("/")
        .filter((segment) => segment.startsWith("$"))
        .map((segment) => segment.slice(1))

      const documented = Object.keys(
        endpointDocs[name as keyof typeof endpointDocs].params ?? {}
      )

      expect(documented.sort()).toEqual(declared.sort())
    }
  })

  it("requires an action's former path parameters among its values", () => {
    for (const { name, action } of actions) {
      const values = actionSchema(action).properties.values
      for (const param of Object.keys(
        endpointDocs[name as keyof typeof endpointDocs].params ?? {}
      )) {
        expect(values.required, action).toContain(param)
        expect(values.properties?.[param], action).toMatchObject({
          type: "string"
        })
      }
    }
  })

  it("keeps the mount out of the paths", async () => {
    const { auth } = await createTestServer({ basePath: "/auth" })
    const document = buildOpenAPIDocument(auth.config)

    expect(document.servers[0]?.url.endsWith("/auth")).toBe(true)
    expect(
      Object.keys(document.paths).filter((path) => path.startsWith("/auth/"))
    ).toEqual([])
  })

  it("resolves every $ref it emits", () => {
    const schemas = reference.components.schemas as Record<string, unknown>

    for (const ref of new Set(refs(reference))) {
      expect(ref.startsWith("#/components/schemas/")).toBe(true)
      expect(schemas).toHaveProperty(ref.replace("#/components/schemas/", ""))
    }
  })

  it("publishes no schema that nothing references", () => {
    const referenced = new Set(
      refs(reference).map((ref) => ref.replace("#/components/schemas/", ""))
    )
    const schemas = reference.components.schemas as Record<string, unknown>

    expect(
      Object.keys(schemas).filter((name) => !referenced.has(name))
    ).toEqual([])
  })

  it("survives the JSON round trip it is served through", () => {
    expect(JSON.parse(JSON.stringify(reference))).toEqual(reference)
  })

  it("enumerates the error codes on the shared envelope", () => {
    const schemas = reference.components.schemas as Record<
      string,
      {
        properties: Record<string, { enum?: readonly string[] }>
        required?: string[]
      }
    >

    expect(schemas.AuthError?.properties.errorCode?.enum).toEqual(ERROR_CODES)
    expect(schemas.AuthError?.required).toEqual(["requestId", "errorCode"])
    expect(schemas.AuthError?.properties).not.toHaveProperty("message")
  })

  it("documents the origin refusals and the body cap on every state-changing operation", () => {
    const undocumented = Object.entries(reference.paths).flatMap(
      ([path, item]) =>
        Object.entries(item as Record<string, { responses: object }>)
          .filter(([method]) => !["get", "head", "options"].includes(method))
          .filter(
            ([, operation]) =>
              !("403" in operation.responses) ||
              !("413" in operation.responses) ||
              !("415" in operation.responses)
          )
          .map(([method]) => `${method.toUpperCase()} ${path}`)
    )

    expect(undocumented).toEqual([])
  })

  it("declares object values on every action and no body on a route", () => {
    for (const { action } of actions) {
      expect(actionSchema(action).properties.values.type, action).toBe("object")
    }
    expect(actionSchema("get_access_token").properties.values).toEqual({
      type: "object"
    })
    for (const { endpoint } of routes) {
      if (!("path" in endpoint)) continue
      expect(
        reference.paths[endpoint.path.replace(/\$(\w+)/g, "{$1}")]?.get
      ).not.toHaveProperty("requestBody")
    }
  })

  it("answers an action sent the way the document describes it", async () => {
    const context = await createTestServer()
    const send = (headers: Record<string, string>) =>
      context.auth.handler(
        new Request("http://localhost:3000/api/auth/action", {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", ...headers },
          body: new TextEncoder().encode(
            JSON.stringify({ action: "get_access_token", values: {} })
          )
        })
      )

    expect((await send({ "content-type": "text/plain" })).status).toBe(415)
    expect((await send({ "content-type": "application/json" })).status).toBe(
      200
    )
    expect((await send({})).status).toBe(200)
  })

  it("documents both the cookie and the redirect on the callback's 302", () => {
    const callback = responsesOf("/callback/{provider}", "get")["302"]

    expect(Object.keys(callback?.headers ?? {})).toEqual([
      "Set-Cookie",
      "Location"
    ])
  })

  it("names the cookie each action actually writes", () => {
    const describes = (name: string) => actionSchema(name).description

    expect(describes("start_provider_signin")).toContain(
      "Writes the OAuth state cookie, HttpOnly and SameSite=Lax."
    )
    expect(describes("cancel_password_reset")).not.toContain(
      "Writes the OAuth state cookie"
    )
    expect(describes("confirm_session_revocation")).not.toContain(
      "Writes `auth-ts.refresh"
    )
    expect(describes("verify_email_code_signin_email_code")).toContain(
      "Writes `auth-ts.refresh.<userId>.<sessionId>` and the active cookie `auth-ts.refresh`, both holding the new session, HttpOnly and SameSite=Lax. Clears the cookies of the sessions it replaces."
    )
    expect(describes("sign_out")).toContain(
      "Clears every `auth-ts.refresh.<userId>.<sessionId>` cookie of the users signed out. If the active user is one of them, sets the active cookie `auth-ts.refresh` to the most recently used user left, or clears it."
    )
    expect(describes("switch_user")).toContain(
      "Sets the active cookie `auth-ts.refresh` to the user's session and re-sends that session's `auth-ts.refresh.<userId>.<sessionId>`. Both lifetimes renew."
    )
    expect(describes("get_access_token")).toContain(
      "Reads the active cookie `auth-ts.refresh`. Re-sends the answered session's `auth-ts.refresh.<userId>.<sessionId>`, which renews its lifetime, and re-sends `auth-ts.refresh` when the session records a use. If the active session has ended, clears its cookies and makes the most recently used live session active, or clears `auth-ts.refresh` when none is left. Clears the cookies of other sessions found ended."
    )
  })

  it("documents the failures each action actually answers", () => {
    expect(actionSchema("get_provider_access_token").description).toContain(
      "- 403:"
    )
    expect(
      actionSchema("verify_email_code_signin_email_code").description
    ).toContain("- 401:")
    expect(responsesOf("/action", "post")).toHaveProperty("403")
    expect(responsesOf("/action", "post")).toHaveProperty("401")
  })

  it("gives every operation a summary", () => {
    const unnamed = Object.entries(reference.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, { summary?: string }>)
        .filter(([, operation]) => !operation.summary)
        .map(([method]) => `${method.toUpperCase()} ${path}`)
    )

    expect(unnamed).toEqual([])
    for (const { action } of actions) {
      expect(actionSchema(action).description, action).not.toMatch(/^undefined/)
    }
  })
})

describe("buildOpenAPIDocument, given a real config", () => {
  it("drops the actions and routes that configuration would 404", async () => {
    const { auth } = await createTestServer({
      guest: false,
      multiUser: false,
      providers: {}
    })

    const document = buildOpenAPIDocument(auth.config)
    const present = Object.keys(actionSchemas(document))

    expect(present.length).toBeLessThan(
      Object.keys(actionSchemas(reference)).length
    )
    expect(
      actionOperation(document).requestBody.content["application/json"].schema
        .oneOf
    ).toHaveLength(present.length)
    expect(present).not.toContain("sign_in_as_guest")
    expect(present).not.toContain("get_users")
    expect(present).not.toContain("start_provider_connection_provider_signin")
    expect(present).toContain("start_email_code_signin")
    expect(document.paths).not.toHaveProperty("/callback/{provider}")
  })

  it("matches actual user nulls and admin responses", async () => {
    const context = await createTestServer({
      guest: true,
      user: {
        additionalFields: { plan: "string", seats: "number", beta: "boolean" }
      }
    })
    const signedIn = await context.auth.handler(action("sign_in_as_guest"))
    const refreshToken = required(readRefreshCookie(signedIn), "refresh").value
    const { user } = await valuesOf<{ user: { id: string } }>(signedIn)
    await context.db.update({
      table: "users",
      where: { id: { eq: user.id } },
      values: { type: "admin", plan: null, seats: null, beta: null }
    })
    const response = await context.auth.handler(
      action(
        "get_access_token",
        {},
        { cookies: refreshCookieFor(refreshToken) }
      )
    )
    expect(response.status).toBe(200)
    const body = await valuesOf<{ user: Record<string, unknown> }>(response)
    expect(body.user.type).toBe("admin")
    const document = buildOpenAPIDocument(context.auth.config)
    const schemas = document.components.schemas as Record<string, JsonSchema>
    const publishedUser = required(schemas.User, "user schema")
    expect(publishedUser.properties?.type).toMatchObject({
      enum: ["user", "guest", "admin"]
    })
    for (const field of [
      "email",
      "phoneNumber",
      "name",
      "image",
      "primaryUserId",
      "plan",
      "seats",
      "beta"
    ]) {
      expect(body.user[field]).toBeNull()
      expect(publishedUser.properties?.[field]).toMatchObject({
        oneOf: [expect.anything(), { type: "null" }]
      })
      expect(publishedUser.required).not.toContain(field)
    }
    for (const [field, type] of [
      ["plan", "string"],
      ["seats", "number"],
      ["beta", "boolean"]
    ]) {
      expect(publishedUser.properties?.[required(field, "field")]).toEqual({
        oneOf: [{ type }, { type: "null" }]
      })
    }
  })

  it("narrows provider to the providers actually configured", async () => {
    const { auth } = await createTestServer({
      baseURL: "https://app.example.com",
      providers: {
        github: { clientId: "a", clientSecret: "b" },
        google: { clientId: "c", clientSecret: "d" }
      }
    })

    const document = buildOpenAPIDocument(auth.config)
    for (const name of [
      "start_provider_signin",
      "start_provider_connection_provider_signin"
    ]) {
      expect(
        actionSchema(name, document).properties.values.properties?.provider,
        name
      ).toMatchObject({ type: "string", enum: ["github", "google"] })
    }
    const callback = document.paths["/callback/{provider}"] as
      | Record<
          string,
          {
            parameters: Array<{
              name: string
              in: string
              schema: { enum?: string[] }
            }>
          }
        >
      | undefined
    expect(
      callback?.get?.parameters.find((parameter) => parameter.in === "path")
        ?.schema.enum
    ).toEqual(["github", "google"])
  })

  it("adds the declared additional fields to the user it describes", async () => {
    const { auth } = await createTestServer({
      user: { additionalFields: { plan: "string" } }
    })

    const document = buildOpenAPIDocument(auth.config)
    const user = document.components.schemas as Record<
      string,
      { properties: Record<string, unknown> }
    >

    expect(user.User?.properties).toHaveProperty("plan")
  })

  it("adds the declared additional fields to every action's values that take them", async () => {
    const context = await createTestServer({
      guest: true,
      password: { verifyPasswordStrength: () => true },
      providers: { github: { clientId: "a", clientSecret: "b" } },
      user: { additionalFields: { plan: "string", seats: "number" } }
    })
    const document = buildOpenAPIDocument(context.auth.config)
    const present = actionSchemas(document)
    const fields = { plan: { type: "string" }, seats: { type: "number" } }
    const placements = Object.fromEntries(
      Object.entries(endpointDocs).flatMap(([name, docs]) =>
        docs.additionalFields ? [[name, docs.additionalFields]] : []
      )
    )

    expect(placements).toEqual({
      updateUser: "flat",
      signInAsGuest: "nested",
      signInWithCode: "nested",
      signInWithProvider: "nested",
      setSignupPassword: "nested"
    })
    const taking = actions.filter(({ name }) => name in placements)
    for (const { name, action } of taking) {
      const placement = placements[name]
      const values = required(present[action], `${action} schema`).properties
        .values
      const docs = endpointDocs[name as keyof typeof endpointDocs]
      const params = Object.keys(docs.params ?? {})
      expect(values.properties, action).toMatchObject(
        placement === "flat"
          ? fields
          : {
              additionalFields: {
                type: "object",
                properties: fields,
                additionalProperties: false
              }
            }
      )
      expect(Object.keys(values.properties ?? {}), action).toEqual([
        ...params,
        ...Object.keys(docs.body?.properties ?? {}),
        ...(placement === "flat" ? Object.keys(fields) : ["additionalFields"])
      ])
      expect(values.required, action).toEqual(
        params.length
          ? [...params, ...(docs.body?.required ?? [])]
          : docs.body?.required
      )
    }
    expect(
      Object.entries(present)
        .filter(([name]) => !taking.some(({ action }) => action === name))
        .filter(([, schema]) =>
          JSON.stringify(schema.properties.values).match(
            /additionalFields|plan|seats/
          )
        )
        .map(([name]) => name)
    ).toEqual([])

    const send = (name: string, values: object, token?: string) =>
      context.auth.handler(action(name, values, token ? { token } : {}))
    const guest = await send("sign_in_as_guest", {
      additionalFields: { plan: "pro", seats: 3 }
    })
    const signedIn = await valuesOf<{
      token: string
      user: Record<string, unknown>
    }>(guest)
    expect(signedIn.user).toMatchObject({ plan: "pro", seats: 3 })
    const updated = await send("update_user", { seats: 4 }, signedIn.token)
    expect((await valuesOf<{ seats: number }>(updated)).seats).toBe(4)

    for (const additionalFields of [
      { plan: 1 },
      { seats: "3" },
      { plan: null },
      { beta: true }
    ]) {
      const refusals = await Promise.all([
        send("update_user", additionalFields, signedIn.token),
        send("sign_in_as_guest", { additionalFields }),
        send("verify_email_code_signin_email_code", {
          code: "ABCDEFGH",
          additionalFields
        }),
        send("start_provider_signin", { provider: "github", additionalFields }),
        send("set_signup_password", {
          password: "correct horse battery staple",
          additionalFields
        })
      ])
      expect(
        refusals.map(({ status }) => status),
        JSON.stringify(additionalFields)
      ).toEqual([400, 400, 400, 400, 400])
    }
    for (const response of [
      await send("start_provider_signin", { provider: "github" }),
      await send("start_provider_signin", {
        provider: "github",
        additionalFields: { plan: "pro" }
      })
    ]) {
      expect(response.status).toBe(200)
    }
  })

  it("leaves the values alone when no field is declared", async () => {
    const { auth } = await createTestServer({ guest: true })
    const document = buildOpenAPIDocument(auth.config)

    expect(JSON.stringify(document.paths)).not.toContain("additionalFields")
    expect(
      JSON.stringify(actionSchemas(document)).includes("additionalFields")
    ).toBe(false)
    expect(actionSchema("update_user", document)).toEqual(
      actionSchema("update_user")
    )
  })

  it.each([
    [undefined, undefined, "/api/auth"],
    [undefined, "https://app.example.com", "https://app.example.com/api/auth"],
    ["/", undefined, ""],
    ["/", "https://app.example.com", "https://app.example.com"],
    ["/v1/auth", undefined, "/v1/auth"],
    ["/v1/auth", "https://app.example.com", "https://app.example.com/v1/auth"]
  ])(
    "joins the mount %s and baseURL %s into the server %s",
    async (basePath, baseURL, server) => {
      const { auth } = await createTestServer({
        ...(basePath && { basePath }),
        ...(baseURL && { baseURL })
      })
      const document = buildOpenAPIDocument(auth.config)

      expect(document.servers).toEqual([{ url: server }])
      expect(
        Object.keys(document.paths)
          .map((path) => `${server}${path}`.replace(/^https:\/\//, ""))
          .filter((url) => url.includes("//"))
      ).toEqual([])
    }
  )

  it("names the configured cookie in the security scheme", async () => {
    const { auth } = await createTestServer({
      cookie: { name: "session.refresh" }
    })

    const document = buildOpenAPIDocument(auth.config)
    const schemes = document.components.securitySchemes as Record<
      string,
      { name?: string }
    >

    expect(schemes.cookieAuth?.name).toBe("session.refresh")
  })
})
