import { auth } from "@/lib/auth"

const handler = (request: Request) => auth.handleRequest({ request })

export { handler as GET, handler as POST, handler as OPTIONS }
