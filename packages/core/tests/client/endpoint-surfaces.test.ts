import { readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  clientCalls,
  serverEndpoints
} from "../../../../tools/testing/endpoint-surfaces"

const METHODS = join(__dirname, "../../src/client/methods")
const ENDPOINTS = join(__dirname, "../../src/endpoints")

const SERVER_ONLY = {
  callbackProvider: "a top-level browser navigation, not a fetch",
  getJwks: "read by third-party verifiers, never by this client",
  getDiscovery: "read by third-party verifiers, never by this client",
  getOpenAPIDocument: "documentation, served to tools rather than to an app",
  getReference: "documentation, served to browsers rather than to an app"
}

const ALSO_SENDS: Record<string, string[]> = {
  signOut: ["sign_out_all_devices"],
  switchUser: ["get_access_token"]
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) return sourceFiles(path)

    return path.endsWith(".ts") ? [path] : []
  })
}

const calls = sourceFiles(METHODS).flatMap((file) => clientCalls(file))
const endpoints = sourceFiles(ENDPOINTS).flatMap((file) =>
  serverEndpoints(file)
)
const byName = new Map(endpoints.map((endpoint) => [endpoint.name, endpoint]))
const known = new Set(endpoints.flatMap((endpoint) => endpoint.actions))
const patternOf = (action: string) =>
  new RegExp(`^${action.replaceAll("$", "[a-z]+")}$`)
const sentPatterns = calls.flatMap((call) => call.actions.map(patternOf))

describe("client and server endpoint surfaces", () => {
  it("finds a request for every client method", () => {
    expect(calls.length).toBeGreaterThan(0)
  })

  it("names each method after the endpoint it calls", () => {
    const unknown = calls
      .map((call) => call.name)
      .filter((name) => !byName.has(name))

    expect(unknown).toEqual([])
  })

  it("covers every endpoint a client is meant to reach", () => {
    const missing = endpoints
      .filter(
        (endpoint) =>
          !(endpoint.name in SERVER_ONLY) &&
          !endpoint.actions.some((action) =>
            sentPatterns.some((pattern) => pattern.test(action))
          )
      )
      .map((endpoint) => endpoint.name)

    expect(missing).toEqual([])
  })

  it("sends only actions the endpoint declares", () => {
    const mismatched = calls.flatMap((call) => {
      const declared = [
        ...(byName.get(call.name)?.actions ?? []),
        ...(ALSO_SENDS[call.name] ?? [])
      ]

      return call.actions
        .filter((action) => action.includes("$") || known.has(action))
        .flatMap((action) => {
          return declared.some((name) => patternOf(action).test(name))
            ? []
            : [`${call.name}: sends ${action}`]
        })
    })

    expect(mismatched).toEqual([])
  })

  it("finds the server's actions", () => {
    expect(known.size).toBeGreaterThan(0)
  })
})
