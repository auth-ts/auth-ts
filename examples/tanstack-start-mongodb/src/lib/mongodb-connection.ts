import { DatabaseConstraintError, type Step } from "@auth-ts/auth/adapters"
import { runSteps } from "@auth-ts/auth/adapters/mongodb"
import { DurableObject } from "cloudflare:workers"
import { MongoClient } from "mongodb"

// Cloudflare's types refuse `unknown`.
type StepsResponse = { results: ({} | null | undefined)[] } | { constraintError: string }

// A Worker can't reuse a connection in another request, but a Durable Object can.
// https://developers.cloudflare.com/workers/databases/third-party-integrations/mongodb/
export class MongoDBConnection extends DurableObject<Env> {
  private client = new MongoClient(this.env.MONGODB_URI, {
    // It can open 6 at a time, and each of the 3 servers of a cluster has one for monitoring.
    maxPoolSize: 3,
    serverMonitoringMode: "poll",
    // Only this notices that a server is down. Until then, every request to it fails.
    heartbeatFrequencyMS: 1000,
    maxIdleTimeMS: 20_000,
    serverSelectionTimeoutMS: 5000
  })

  public async run(steps: readonly Step[]): Promise<StepsResponse> {
    try {
      return { results: await runSteps(this.client, steps) }
    } catch (error) {
      // The class of an error doesn't get through to the Worker.
      if (error instanceof DatabaseConstraintError) {
        return { constraintError: error.message }
      }

      throw error
    }
  }
}
