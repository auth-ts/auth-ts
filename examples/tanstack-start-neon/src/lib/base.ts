export function normalizeVerificationCode(value: string): string {
  return value.replaceAll(" ", "").replaceAll("-", "")
}

export function normalizeEmailCode(value: string): string {
  return normalizeVerificationCode(value).toUpperCase()
}
