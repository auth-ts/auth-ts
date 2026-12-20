import type { AuthUser } from "../../core/auth-database"

// Omit over the index signature erases fields
/** Turns JSON timestamp strings into `Date`s. */
export function reviveUser(user: AuthUser): AuthUser {
  return {
    ...user,
    createdAt: new Date(user.createdAt),
    updatedAt: new Date(user.updatedAt)
  }
}
