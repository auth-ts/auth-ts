import { AuthApiError } from "./auth-api-error"

const MAX_BODY_BYTES = 16 * 1024

/** An action's `values`; unknown keys are refused. */
export function readValues<T>(
  values: Record<string, unknown>,
  accepted: readonly string[]
): T {
  for (const key of Object.keys(values)) {
    if (!accepted.includes(key)) throw new AuthApiError("invalid_field")
  }

  return values as T
}

/** The `POST /action` body. */
export async function readAction(request: Request) {
  const parsed = parse(await readCapped(request))
  const { action, values, ...rest } = isObject(parsed)
    ? parsed
    : ({} as Record<string, unknown>)
  if (
    typeof action !== "string" ||
    !isObject(values) ||
    Object.keys(rest).length > 0
  ) {
    throw new AuthApiError("invalid_field")
  }

  return { action, values }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

async function readCapped(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    throw new AuthApiError("payload_too_large")
  }
  const reader = request.body?.getReader()
  if (!reader) return ""

  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    received += value.byteLength
    if (received > MAX_BODY_BYTES) {
      await reader.cancel()
      throw new AuthApiError("payload_too_large")
    }
    chunks.push(value)
  }

  return new TextDecoder().decode(concat(chunks, received))
}

function concat(chunks: Uint8Array[], length: number) {
  const joined = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    joined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return joined
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
