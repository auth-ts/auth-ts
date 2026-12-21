export function verifyPhoneNumberPattern(phoneNumber: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(phoneNumber)
}
