import { createAuth } from "@auth-ts/auth"
import { authDatabase } from "./auth-database"

export const auth = createAuth({
  database: authDatabase,
  password: true,
  passkey: true,
  emailCode: true,
  sendEmail: async (toEmailAddress, subject, body) => {
    console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}

auth.ts example: https://demo.authts.dev
`)
  },
  clientIPAddressHeader: "CF-Connecting-IP"
})
