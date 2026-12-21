export function generateEmailAddressVerificationCode(): string {
  for (;;) {
    const randomBytes = new Uint8Array(4)
    crypto.getRandomValues(randomBytes)
    const randomUint = new DataView(randomBytes.buffer).getUint32(0) >>> 5

    if (randomUint < 100_000_000) {
      return randomUint.toString().padStart(8, "0")
    }
  }
}
