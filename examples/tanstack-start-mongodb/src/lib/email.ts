import { canSendCodes } from "./codes"

// Logs emails and verification codes to stdout for local development.
// Replace this with a real email delivery provider before deploying to production.
export async function sendEmail(
  toEmailAddress: string,
  subject: string,
  body: string
): Promise<void> {
  if (!canSendCodes) {
    throw new Error("Email sending is disabled in demo mode")
  }

  console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}

auth.ts demo: https://demo.authts.dev
`)
}
