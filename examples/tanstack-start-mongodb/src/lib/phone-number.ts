export function normalizePhoneNumber(value: string): string {
  return value.replace(/[\s().-]/g, "")
}

export function getUserIdentifier(
  value: string
): { emailAddress: string } | { phoneNumber: string } {
  return value.includes("@")
    ? { emailAddress: value.trim() }
    : { phoneNumber: normalizePhoneNumber(value) }
}

export function getAccountIdentifier(
  value: string
): { emailAddress: string } | { phoneNumber: string } | { username: string } {
  return value.includes("@") || normalizePhoneNumber(value).startsWith("+")
    ? getUserIdentifier(value)
    : { username: value.trim() }
}
