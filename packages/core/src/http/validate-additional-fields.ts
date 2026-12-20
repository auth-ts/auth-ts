import type { AdditionalFieldsSchema } from "../core/auth-database"
import { AuthApiError } from "./auth-api-error"
import { AuthConfigError } from "./auth-config-error"

/** A validated set of additional-field values. */
export type AdditionalFieldValues = Record<string, string | number | boolean>

/** Rejects a schema that redeclares core fields. */
export function assertNoReservedFields(
  schema: AdditionalFieldsSchema,
  reserved: readonly string[]
) {
  for (const fieldName of Object.keys(schema)) {
    if (reserved.includes(fieldName)) {
      throw new AuthConfigError(
        `user.additionalFields cannot declare "${fieldName}" — core owns that field. Reserved: ${reserved.join(", ")}.`
      )
    }
  }
}

/** Rejects undeclared keys, wrong primitive types and non-finite numbers. */
export function validateAdditionalFields(
  schema: AdditionalFieldsSchema,
  value: unknown
): AdditionalFieldValues {
  if (value === undefined || value === null) return {}

  if (typeof value !== "object" || Array.isArray(value)) {
    throw new AuthApiError("invalid_field")
  }

  const validated: AdditionalFieldValues = {}

  for (const [fieldName, fieldValue] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (fieldValue === undefined) continue

    const declaredType = schema[fieldName]
    if (!declaredType) {
      throw new AuthApiError("invalid_field")
    }

    if (
      typeof fieldValue !== declaredType ||
      (typeof fieldValue === "number" && !Number.isFinite(fieldValue))
    ) {
      throw new AuthApiError("invalid_field")
    }

    validated[fieldName] = fieldValue as string | number | boolean
  }

  return validated
}
