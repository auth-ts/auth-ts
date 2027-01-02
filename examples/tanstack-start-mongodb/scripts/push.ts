import { createCollections } from "@auth-ts/auth/adapters/mongodb"
import { MongoClient } from "mongodb"

const client = new MongoClient(process.env.MONGODB_URI!)

try {
  await createCollections(client)
  console.log("The collections and indexes are ready.")
} finally {
  await client.close()
}
