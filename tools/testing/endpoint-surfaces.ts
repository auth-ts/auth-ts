import { readFileSync } from "node:fs"

// The actions one client method sends
export interface ClientCall {
  /** The method's name on `authClient`. */
  name: string
  /** `$` stands for an interpolated part. */
  actions: string[]
}

// `createGetToken` provides `authClient.getToken`
const EXPORTED_FUNCTION = /export (?:async )?function (\w+)\s*\(/g
const ACTION_NAME = /["`]([a-z]+(?:_(?:[a-z]+|\$\{[^}]*\}))+)["`]/g

// Skips braces in defaults and return types
function functionBody(source: string, from: number) {
  let parens = 0
  let afterParameters = from
  for (let cursor = from; cursor < source.length; cursor++) {
    if (source[cursor] === "(") parens++
    if (source[cursor] === ")") {
      parens--
      if (parens === 0) {
        afterParameters = cursor + 1
        break
      }
    }
  }

  let angles = 0
  let opening = -1
  for (let cursor = afterParameters; cursor < source.length; cursor++) {
    const character = source[cursor]
    if (character === "<") angles++
    if (character === ">") angles = Math.max(0, angles - 1)
    if (character === "{" && angles === 0) {
      opening = cursor
      break
    }
  }
  if (opening === -1) return ""

  let depth = 0
  for (let cursor = opening; cursor < source.length; cursor++) {
    const character = source[cursor]
    if (character === "{") depth++
    if (character === "}") {
      depth--
      if (depth === 0) return source.slice(opening, cursor + 1)
    }
  }

  return source.slice(opening)
}

// Reads every snake_case literal in the body
export function clientCalls(filePath: string) {
  return clientCallsInSource(readFileSync(filePath, "utf8"))
}

export function clientCallsInSource(source: string) {
  const calls: ClientCall[] = []
  EXPORTED_FUNCTION.lastIndex = 0
  for (const match of source.matchAll(EXPORTED_FUNCTION)) {
    const captured = match[1]
    if (captured === undefined) continue
    const name = captured.startsWith("create")
      ? captured.charAt(6).toLowerCase() + captured.slice(7)
      : captured

    const body = functionBody(source, match.index + match[0].length - 1)
    const actions = [...body.matchAll(ACTION_NAME)].flatMap((found) =>
      found[1] === undefined ? [] : [found[1].replace(/\$\{[^}]*\}/g, "$")]
    )
    if (actions.length > 0) calls.push({ name, actions })
  }

  return calls
}

/** One action or route the server declares. */
export interface ServerEndpoint {
  name: string
  /** Empty for a route. */
  actions: string[]
}

const DEFINED_ENDPOINT =
  /export const (\w+) = defineEndpoint\(\{\s*(?:action:\s*(\[[^\]]*\]|"[^"]*")|method:)/g

// Read, not imported: the registry is private
export function serverEndpoints(filePath: string) {
  return serverEndpointsInSource(readFileSync(filePath, "utf8"))
}

export function serverEndpointsInSource(source: string) {
  DEFINED_ENDPOINT.lastIndex = 0

  return [...source.matchAll(DEFINED_ENDPOINT)].flatMap<ServerEndpoint>(
    ([, name, action]) =>
      name === undefined
        ? []
        : [
            {
              name,
              actions: [...(action ?? "").matchAll(/"([^"]*)"/g)].flatMap(
                ([, value]) => (value === undefined ? [] : [value])
              )
            }
          ]
  )
}
