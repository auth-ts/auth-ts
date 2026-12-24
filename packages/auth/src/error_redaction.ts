export function stripErrorParams(error: unknown): unknown {
  if (!hasParamsInChain(error)) {
    return error
  }

  return cloneWithoutParams(error, new Map())
}

function hasParamsInChain(error: unknown): boolean {
  const visited = new Set<object>()
  let current: unknown = error

  while (typeof current === "object" && current !== null && !visited.has(current)) {
    visited.add(current)

    if ("params" in current) {
      return true
    }

    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined
  }

  return false
}

function defineOwnProperty(target: object, key: string, value: unknown, enumerable = true): void {
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable,
    configurable: true
  })
}

function cloneWithoutParams(error: unknown, clones: Map<object, unknown>): unknown {
  if (typeof error !== "object" || error === null) {
    return error
  }

  if (clones.has(error)) {
    return clones.get(error)
  }

  if (error instanceof Error) {
    const sanitized = new Error(error.message)
    clones.set(error, sanitized)
    sanitized.name = error.name

    if (error.stack !== undefined) {
      sanitized.stack = error.stack
    }

    if ("cause" in error && error.cause !== undefined) {
      defineOwnProperty(sanitized, "cause", cloneWithoutParams(error.cause, clones), false)
    }

    for (const key of Object.keys(error)) {
      if (key !== "params" && key !== "cause") {
        defineOwnProperty(sanitized, key, (error as unknown as Record<string, unknown>)[key])
      }
    }

    if ("code" in error && !Object.hasOwn(sanitized, "code")) {
      defineOwnProperty(sanitized, "code", (error as unknown as Record<string, unknown>).code)
    }

    if ("errno" in error && !Object.hasOwn(sanitized, "errno")) {
      defineOwnProperty(sanitized, "errno", (error as unknown as Record<string, unknown>).errno)
    }

    return sanitized
  }

  const sanitized: Record<string, unknown> = {}
  clones.set(error, sanitized)

  for (const key of Object.keys(error)) {
    if (key !== "params") {
      defineOwnProperty(
        sanitized,
        key,
        key === "cause"
          ? cloneWithoutParams((error as Record<string, unknown>).cause, clones)
          : (error as Record<string, unknown>)[key]
      )
    }
  }

  if ("cause" in error && error.cause !== undefined && !Object.hasOwn(sanitized, "cause")) {
    defineOwnProperty(
      sanitized,
      "cause",
      cloneWithoutParams((error as { cause?: unknown }).cause, clones)
    )
  }

  if ("code" in error && !Object.hasOwn(sanitized, "code")) {
    defineOwnProperty(sanitized, "code", (error as Record<string, unknown>).code)
  }

  if ("errno" in error && !Object.hasOwn(sanitized, "errno")) {
    defineOwnProperty(sanitized, "errno", (error as Record<string, unknown>).errno)
  }

  return sanitized
}
