/** Hint cookies are named `auth-ts.hint.<stamp>`. */
export const HINT_COOKIE_NAME = "auth-ts.hint"

const NOBODY = "out"
const USER = "user."

/** One hint cookie; no `userId` means nobody. */
export interface Hint {
  name: string
  stamp: number
  value: string
  userId?: string
}

/** A hint's value: one user, or nobody. */
export function hintValue(userId?: string) {
  return userId === undefined ? NOBODY : `${USER}${encodeURIComponent(userId)}`
}

/** Well-formed hints, greatest stamp first. */
export function readHints(cookies: string | null | undefined) {
  const hints: Hint[] = []
  for (const entry of cookies?.split(";") ?? []) {
    const separator = entry.indexOf("=")
    if (separator === -1) continue
    const name = entry.slice(0, separator).trim()
    const digits = name.slice(HINT_COOKIE_NAME.length + 1)
    if (
      !name.startsWith(`${HINT_COOKIE_NAME}.`) ||
      !/^(0|[1-9]\d{0,15})$/.test(digits)
    )
      continue
    const stamp = Number(digits)
    if (!Number.isSafeInteger(stamp)) continue

    const value = entry.slice(separator + 1).trim()
    if (value === NOBODY) hints.push({ name, stamp, value })
    if (!value.startsWith(USER)) continue
    try {
      const userId = decodeURIComponent(value.slice(USER.length))
      hints.push({ name, stamp, value, userId })
    } catch {}
  }

  return hints.sort((first, second) => second.stamp - first.stamp)
}

/** The greatest stamp; `null` if values differ. */
export function winningHint(hints: Hint[]) {
  const [first] = hints
  if (!first) return undefined

  // One stamp with two values is planted
  return hints.some(
    ({ stamp, value }) => stamp === first.stamp && value !== first.value
  )
    ? null
    : first
}
