import { createVectorChecks } from "./passkey_vectors"

// The tests bundle this, and run it on Workers.
const worker: { fetch(): Response } = {
  fetch() {
    const checks = createVectorChecks()

    return Response.json(
      checks.map(({ name, actual, expected }) => ({ name, actual: actual(), expected }))
    )
  }
}

export default worker
