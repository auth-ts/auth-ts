import { AuthApiError } from "./auth-api-error"

const MAX_BODY_BYTES = 16 * 1024

/** The JSON body; unknown keys are refused. */
export async function readBody<T>(
  request: Request,
  accepted: readonly string[]
): Promise<T> {
  const parsed = parse(await readCapped(request))
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new AuthApiError("invalidField", {
      message: "The body must be a JSON object."
    })
  }
  const body = parsed as Record<string, unknown>

  for (const key of Object.keys(body)) {
    if (!accepted.includes(key)) {
      throw new AuthApiError("invalidField", {
        message: `${key} is not accepted here.`
      })
    }
  }

  return body as T
}

async function readCapped(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    throw new AuthApiError("payloadTooLarge")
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
      throw new AuthApiError("payloadTooLarge")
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
  if (text === "") return {}
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
