import { AuthApiError } from "../http/auth-api-error"

// The author's email_address.go, MIT
/** Whether an address can identify an account. */
export function verifyAccountIdentifierEmailPattern(email: string) {
  if (email.length > 100) {
    return false
  }
  const parts = email.split("@")
  if (parts.length !== 2) {
    return false
  }
  const [localPart = "", domainPart = ""] = parts
  const localPartAllowed = verifyEmailLocalPart(localPart)
  if (!localPartAllowed) {
    return false
  }
  return verifyEmailDomainPart(domainPart)
}

function verifyEmailLocalPart(part: string) {
  if (part.length < 1) {
    return false
  }
  for (const char of part) {
    if (char >= "a" && char <= "z") {
      continue
    }
    if (char >= "0" && char <= "9") {
      continue
    }
    if (char === "." || char === "-" || char === "_" || char === "+") {
      continue
    }
    return false
  }
  return true
}

function verifyEmailDomainPart(part: string) {
  if (part.length < 1) {
    return false
  }
  let periodIncluded = false
  for (const char of part) {
    if (char >= "a" && char <= "z") {
      continue
    }
    if (char >= "0" && char <= "9") {
      continue
    }
    if (char === ".") {
      periodIncluded = true
      continue
    }
    if (char === "-") {
      continue
    }
    return false
  }
  if (!periodIncluded) {
    return false
  }
  if (part.startsWith(".") || part.endsWith(".")) {
    return false
  }
  return true
}

/** Bare E.164; never guesses a country code. */
export function normalizePhone(phoneNumber: string) {
  const stripped = phoneNumber.replace(/[\s\-().]/g, "")
  if (!/^\+\d{6,15}$/.test(stripped)) {
    throw new AuthApiError("invalid_field")
  }
  return stripped
}

/** A username as stored, and as typed. */
export function normalizeUsername(username: unknown) {
  if (typeof username !== "string") throw new AuthApiError("invalid_field")
  const displayUsername = username.trim()
  if (!/^[A-Za-z0-9_-]{3,31}$/.test(displayUsername)) {
    throw new AuthApiError("invalid_username")
  }
  return { username: displayUsername.toLowerCase(), displayUsername }
}

/** How a username field is documented. */
export const USERNAME_SCHEMA = {
  type: "string",
  description:
    "3 to 31 letters, digits, `_` or `-`; spaces around it are trimmed. Matched in any case."
} as const
