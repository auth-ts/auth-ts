import { describe, expect, it } from "vitest"
import { endpointRegistry } from "../../src/core/endpoint-registry"
import type { AnyEndpoint } from "../../src/http/define-endpoint"
import { buildOpenAPIDocument } from "../../src/openapi/build-document"
import { ERROR_CODES } from "../../src/openapi/components"
import { endpointDocs } from "../../src/openapi/endpoint-docs-registry"
import type { JsonSchema } from "../../src/openapi/json-schema"
import { createTestServer } from "../helpers/create-test-server"
import {
  readRefreshCookie,
  refreshCookieFor,
  request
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

type Operation = {
  operationId: string
  requestBody?: { content: { "application/json": { schema: JsonSchema } } }
}

function operations(document: typeof reference) {
  return Object.values(document.paths).flatMap((item) => Object.keys(item))
}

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
    const paths = reference.paths as Record<string, Record<string, Operation>>
    const schema = required(
      paths["/sign-in/password"]?.post?.requestBody,
      "sign-in body"
    ).content["application/json"].schema
    const accepts = (body: object) =>
      (schema.required ?? []).every((key) => key in body) &&
      (schema.oneOf ?? []).filter(
        (option) =>
          typeof option !== "string" &&
          (option.required ?? []).every((key) => key in body)
      ).length === 1

    expect(accepts({ email: "a@b.c", password: "p" })).toBe(true)
    expect(accepts({ username: "ada", password: "p" })).toBe(true)
    expect(accepts({ password: "p" })).toBe(false)
    expect(accepts({ email: "a@b.c", username: "ada", password: "p" })).toBe(
      false
    )
  })

  it("describes every endpoint when nothing is configured away", () => {
    expect(operations(reference)).toHaveLength(
      Object.keys(endpointRegistry).length
    )
  })

  it("puts each operation at the path its endpoint declares", () => {
    for (const [name, endpoint] of Object.entries(endpointRegistry) as Array<
      [string, AnyEndpoint]
    >) {
      const path = endpoint.path.replace(/\$(\w+)/g, "{$1}")
      const item = reference.paths[path] as Record<
        string,
        { operationId: string }
      >

      expect(item?.[endpoint.method.toLowerCase()]?.operationId).toBe(name)
    }
  })

  it("documents exactly the path parameters each route has", () => {
    for (const [name, endpoint] of Object.entries(endpointRegistry) as Array<
      [string, AnyEndpoint]
    >) {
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
      { properties: Record<string, { enum?: readonly string[] }> }
    >

    expect(schemas.AuthError?.properties.code?.enum).toEqual(ERROR_CODES)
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

  it("declares a JSON request body on every operation that is not a GET", () => {
    type Operation = {
      requestBody?: {
        required?: boolean
        content?: Record<string, { schema?: JsonSchema }>
      }
    }
    const operations = Object.entries(reference.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, Operation>).map(
        ([method, operation]) => ({ path, method, operation })
      )
    )
    const undeclared = operations
      .filter(({ method }) => method !== "get")
      .filter(
        ({ operation }) =>
          operation.requestBody?.required !== true ||
          operation.requestBody.content?.["application/json"]?.schema?.type !==
            "object"
      )
      .map(({ method, path }) => `${method.toUpperCase()} ${path}`)

    expect(undeclared).toEqual([])
    expect(operations.some(({ method }) => method !== "get")).toBe(true)
    expect(
      operations
        .filter(({ method }) => method === "get")
        .filter(({ operation }) => "requestBody" in operation)
    ).toEqual([])
    expect(
      operations.find(
        ({ path, method }) => path === "/token" && method === "post"
      )?.operation.requestBody?.content
    ).toEqual({ "application/json": { schema: { type: "object" } } })
  })

  it("answers a bodiless POST sent the way the document describes it", async () => {
    const context = await createTestServer()
    const send = (headers: Record<string, string>) =>
      context.auth.handler(
        new Request("http://localhost:3000/api/auth/token", {
          method: "POST",
          headers: { "sec-fetch-site": "same-origin", ...headers },
          ...(headers["content-type"] ? { body: "{}" } : {})
        })
      )

    expect((await send({})).status).toBe(415)
    expect((await send({ "content-type": "application/json" })).status).toBe(
      200
    )
  })

  it("documents both the cookie and the redirect on the callback's 302", () => {
    const callback = responsesOf("/callback/{provider}", "get")["302"]

    expect(Object.keys(callback?.headers ?? {})).toEqual([
      "Set-Cookie",
      "Location"
    ])
  })

  it("names the cookie each response actually writes", () => {
    const setCookie = (path: string, method: string) =>
      Object.values(responsesOf(path, method)).find(
        (response) => response.headers?.["Set-Cookie"]
      )?.headers?.["Set-Cookie"]?.description

    expect(setCookie("/sign-in/provider/{provider}", "post")).toContain("state")
    expect(setCookie("/reset-password/cancel", "post")).toBeUndefined()
    expect(setCookie("/sessions/{id}", "delete")).toBeUndefined()
    expect(setCookie("/sign-in/code", "post")).toBe(
      "Writes `auth-ts.refresh.<userId>.<sessionId>` and the active cookie `auth-ts.refresh`, both holding the new session, HttpOnly and SameSite=Lax. Clears the cookies of the sessions it replaces."
    )
    expect(setCookie("/sign-out", "post")).toBe(
      "Clears every `auth-ts.refresh.<userId>.<sessionId>` cookie of the users signed out. If the active user is one of them, sets the active cookie `auth-ts.refresh` to the most recently used user left, or clears it."
    )
    expect(setCookie("/users/switch", "post")).toBe(
      "Sets the active cookie `auth-ts.refresh` to the user's session and re-sends that session's `auth-ts.refresh.<userId>.<sessionId>`. Both lifetimes renew."
    )
    expect(setCookie("/token", "post")).toBe(
      "Reads the active cookie `auth-ts.refresh`. Re-sends the answered session's `auth-ts.refresh.<userId>.<sessionId>`, which renews its lifetime, and re-sends `auth-ts.refresh` when the session records a use. If the active session has ended, clears its cookies and makes the most recently used live session active, or clears `auth-ts.refresh` when none is left. Clears the cookies of other sessions found ended."
    )
  })

  it("documents the failures each route actually answers", () => {
    expect(responsesOf("/identities/{id}/token", "get")).toHaveProperty("403")
    expect(responsesOf("/sign-in/code", "post")).toHaveProperty("401")
  })

  it("gives every operation a summary", () => {
    const unnamed = Object.entries(reference.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, { summary?: string }>)
        .filter(([, operation]) => !operation.summary)
        .map(([method]) => `${method.toUpperCase()} ${path}`)
    )

    expect(unnamed).toEqual([])
  })
})

describe("buildOpenAPIDocument, given a real config", () => {
  it("drops the routes that configuration would 404", async () => {
    const { auth } = await createTestServer({
      guest: false,
      multiUser: false,
      providers: {}
    })

    const document = buildOpenAPIDocument(auth.config)
    const present = operations(document)

    expect(present.length).toBeLessThan(operations(reference).length)
    expect(document.paths).not.toHaveProperty("/sign-in/guest")
    expect(document.paths).not.toHaveProperty("/users")
    expect(document.paths).not.toHaveProperty("/identities/connect/{provider}")
    expect(document.paths).toHaveProperty("/sign-in/send-code")
  })

  it("matches actual user nulls and admin responses", async () => {
    const context = await createTestServer({
      guest: true,
      user: {
        additionalFields: { plan: "string", seats: "number", beta: "boolean" }
      }
    })
    const signedIn = await context.auth.handler(
      request("POST", "/api/auth/sign-in/guest")
    )
    const refreshToken = required(readRefreshCookie(signedIn), "refresh").value
    const { user } = (await signedIn.json()) as { user: { id: string } }
    await context.db.update({
      table: "users",
      where: { id: { eq: user.id } },
      values: { type: "admin", plan: null, seats: null, beta: null }
    })
    const response = await context.auth.handler(
      request("POST", "/api/auth/token", {
        cookies: refreshCookieFor(refreshToken)
      })
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: Record<string, unknown> }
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

  it("narrows {provider} to the providers actually configured", async () => {
    const { auth } = await createTestServer({
      providers: {
        github: { clientId: "a", clientSecret: "b" },
        google: { clientId: "c", clientSecret: "d" }
      }
    })

    const document = buildOpenAPIDocument(auth.config)
    const item = document.paths["/sign-in/provider/{provider}"] as
      | Record<
          string,
          { parameters: Array<{ name: string; schema: { enum?: string[] } }> }
        >
      | undefined

    expect(
      item?.post?.parameters.find(
        (parameter) => "in" in parameter && parameter.in === "path"
      )?.schema.enum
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

  it("adds the declared additional fields to every request body that takes them", async () => {
    const context = await createTestServer({
      guest: true,
      password: { verifyPasswordStrength: () => true },
      providers: { github: { clientId: "a", clientSecret: "b" } },
      user: { additionalFields: { plan: "string", seats: "number" } }
    })
    const document = buildOpenAPIDocument(context.auth.config)
    const bodies = new Map(
      Object.values(document.paths)
        .flatMap((item) => Object.values(item) as Operation[])
        .map((operation) => [
          operation.operationId,
          operation.requestBody?.content["application/json"].schema
        ])
    )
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
    for (const [name, placement] of Object.entries(placements)) {
      const body = required(bodies.get(name), `${name} body`)
      const declared = endpointDocs[name as keyof typeof endpointDocs].body
      expect(body.properties, name).toMatchObject(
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
      expect(Object.keys(body.properties ?? {}), name).toEqual([
        ...Object.keys(declared?.properties ?? {}),
        ...(placement === "flat" ? Object.keys(fields) : ["additionalFields"])
      ])
      expect(body.required, name).toEqual(declared?.required)
    }
    expect(
      [...bodies].filter(
        ([name, body]) =>
          !(name in placements) &&
          JSON.stringify(body ?? {}).match(/additionalFields|plan|seats/)
      )
    ).toEqual([])

    const send = (path: string, body: unknown, token?: string) =>
      context.auth.handler(
        request("POST", `/api/auth${path}`, { body, ...(token && { token }) })
      )
    const guest = await send("/sign-in/guest", {
      additionalFields: { plan: "pro", seats: 3 }
    })
    const signedIn = (await guest.json()) as {
      token: string
      user: Record<string, unknown>
    }
    expect(signedIn.user).toMatchObject({ plan: "pro", seats: 3 })
    const updated = await send("/user", { seats: 4 }, signedIn.token)
    expect(((await updated.json()) as { seats: number }).seats).toBe(4)

    for (const additionalFields of [
      { plan: 1 },
      { seats: "3" },
      { plan: null },
      { beta: true }
    ]) {
      const refusals = await Promise.all([
        send("/user", additionalFields, signedIn.token),
        send("/sign-in/guest", { additionalFields }),
        send("/sign-in/code", { code: "ABCDEFGH", additionalFields }),
        send("/sign-in/provider/github", { additionalFields }),
        send("/sign-in/set-password", {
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
      await send("/sign-in/provider/github", {}),
      await send("/sign-in/provider/github", {
        additionalFields: { plan: "pro" }
      })
    ]) {
      expect(response.status).toBe(200)
    }
  })

  it("leaves the request bodies alone when no field is declared", async () => {
    const { auth } = await createTestServer({ guest: true })
    const document = buildOpenAPIDocument(auth.config)

    expect(JSON.stringify(document.paths)).not.toContain("additionalFields")
    expect(document.paths["/user"]).toEqual(reference.paths["/user"])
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
