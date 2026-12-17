import { authClient } from "../auth-client"

declare const emailAddress: string
declare const code: string
// ---cut---
await authClient.sendSignInCode({ emailAddress })
await authClient.signInWithCode({ code })

const token = await authClient.getToken()
