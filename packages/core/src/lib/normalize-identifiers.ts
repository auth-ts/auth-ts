// The author's email_address.go, MIT
/** Whether an address can identify an account. */
export function verifyAccountIdentifierEmailAddressPattern(email: string) {
  if (email.length > 100) {
    return false
  }
  const parts = email.split("@")
  if (parts.length !== 2) {
    return false
  }
  const [localPart = "", domainPart = ""] = parts
  const localPartAllowed = verifyEmailAddressLocalPart(localPart)
  if (!localPartAllowed) {
    return false
  }
  return verifyEmailAddressDomainPart(domainPart)
}

function verifyEmailAddressLocalPart(part: string) {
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

function verifyEmailAddressDomainPart(part: string) {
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
    throw new TypeError(
      "Phone numbers must be E.164 — a leading + and 6 to 15 digits, e.g. +15551234567."
    )
  }
  return stripped
}
