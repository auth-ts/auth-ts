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
