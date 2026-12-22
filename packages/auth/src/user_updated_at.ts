import { toUnixSeconds } from "./time"

// Sets user.updated_at in a statement that updates the user. A change can have to wait for another
// one that started later, and then the later time stays.
export function createUserUpdatedAtAssignment(
  now: Date,
  // When the new values can be the same as before, which isn't a change.
  unchanged: { condition: string; params: unknown[] } | null = null
): { assignment: string; params: unknown[] } {
  const seconds = toUnixSeconds(now)

  return {
    assignment: `updated_at = CASE WHEN ${unchanged === null ? "" : `(${unchanged.condition}) OR `}user.updated_at > ? THEN user.updated_at ELSE ? END`,
    params: [...(unchanged?.params ?? []), seconds, seconds]
  }
}
