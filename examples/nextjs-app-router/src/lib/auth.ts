import "server-only"
import { createAuth } from "@auth-ts/auth"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { cookies } from "next/headers"
import { db } from "./database"

// Your public address, such as https://example.com. Set it before you deploy.
const origin = process.env.APP_ORIGIN

export const auth = createAuth({
  ...(origin !== undefined && { origin }),
  database: drizzleAdapter(db),
  emailAddress: {
    // Required. Development only: this prints the code. Send real emails before you deploy.
    // https://authts.dev/docs/production/delivery
    sendCode: async ({ to, code, purpose }) => {
      console.log(to, `Your ${purpose} code is: ${code}`)
    }
  },
  signinCode: true,
  // Next.js refuses this while it renders a page, and auth.ts goes on without it.
  setCookie: async (name, value, options) => {
    const cookieStore = await cookies()
    cookieStore.set(name, value, options)
  }
})
