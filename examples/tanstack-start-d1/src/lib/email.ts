export async function sendEmail(
  toEmailAddress: string,
  subject: string,
  body: string
): Promise<void> {
  console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}

auth.ts demo: https://demo.authts.dev
`)
}
