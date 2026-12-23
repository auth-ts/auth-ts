import { canSendCodes } from "./codes"

// Logs text messages and verification codes to stdout for local development.
// Replace this with a real SMS delivery provider before deploying to production.
export async function sendTextMessage(toPhoneNumber: string, body: string): Promise<void> {
  if (!canSendCodes) {
    throw new Error("Text message sending is disabled in demo mode")
  }

  console.log(`[Text message] To: ${toPhoneNumber}

${body}
`)
}
