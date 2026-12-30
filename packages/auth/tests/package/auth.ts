import { type Auth, createAuth, type EmailCodeDelivery } from "@auth-ts/auth"
import { drizzleAdapter } from "@auth-ts/auth/adapters/drizzle"
import { PGlite } from "@electric-sql/pglite"
import { drizzle, type PgliteDatabase } from "drizzle-orm/pglite"

export const db: PgliteDatabase = drizzle({ client: new PGlite() })

export const codes: string[] = []

const sendCode = async ({ code }: EmailCodeDelivery): Promise<void> => {
  codes.push(code)
}

type Methods = "handleRequest" | "validateRequestSessionToken" | "getUser"

export const auth: Pick<Auth, Methods> = createAuth({
  database: drizzleAdapter(db),
  emailAddress: { sendCode },
  password: true,
  signinCode: true
})
