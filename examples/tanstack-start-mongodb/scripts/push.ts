import { createCollections } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)

try {
  await createCollections(client)
} finally {
  await client.close()
}
