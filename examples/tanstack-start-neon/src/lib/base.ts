export function normalizeVerificationCode(value: string): string {
  return value.replaceAll(" ", "").replaceAll("-", "")
}

export function normalizeEmailCode(value: string): string {
  return normalizeVerificationCode(value).toUpperCase()
}

// The same form works when a username reset doesn't reveal the destination.
export function parsePasswordResetCode(
  value: string
): { phoneCode: string } | { emailCode: string } | null {
  const code = normalizeEmailCode(value)

  if (/^\d{6}$/.test(code)) return { phoneCode: code }
  if (/^[A-Z0-9]{8}$/.test(code)) return { emailCode: code }

  return null
}
