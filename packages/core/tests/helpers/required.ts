import { expect } from "vitest"

export function required<T>(value: T | null | undefined, label: string): T {
  expect(value, `expected ${label} to be present`).toBeDefined()
  expect(value, `expected ${label} not to be null`).not.toBeNull()

  return value as T
}
