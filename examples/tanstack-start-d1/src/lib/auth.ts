import { createAuth } from "@auth-ts/auth"
import { db } from "./database"

export const auth = createAuth({
  database: { db, plural: true, camelCase: true },
  password: true,
  passkey: true,
  emailCode: true,
  rateLimit: "database",
  sendEmail: async (toEmailAddress, subject, body) => {
    console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}

auth.ts example: https://demo.authts.dev
`)
  },
  clientIPAddressHeader: "CF-Connecting-IP"
})
