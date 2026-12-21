import { env } from "cloudflare:workers"
import { neon } from "@neondatabase/serverless"
import { drizzle } from "drizzle-orm/neon-http"

export const db = drizzle(neon(env.DATABASE_URL))
