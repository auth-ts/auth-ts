import { createAuthClient } from "@auth-ts/auth/client"
import type { auth } from "./auth"

export const authClient = createAuthClient<typeof auth>()
