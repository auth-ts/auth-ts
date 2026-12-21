import { createAuth } from "@auth-ts/auth";
import { database } from "./database";

export const auth = createAuth({
  database,
  sendEmail: async (toEmailAddress, subject, body) => {
    console.log(`[Email] To: ${toEmailAddress}
Subject: ${subject}

${body}

auth.ts example: https://demo.authts.dev
`);
  },
  clientIPAddressHeader: "CF-Connecting-IP",
  requestIdHeader: "CF-Ray",
});
