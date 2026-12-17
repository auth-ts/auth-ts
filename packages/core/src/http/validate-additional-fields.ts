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

/** Rejects undeclared keys and wrong primitive types. */
export function validateAdditionalFields(
  schema: AdditionalFieldsSchema,
  value: unknown
): AdditionalFieldValues {
  if (value === undefined || value === null) return {}

  if (typeof value !== "object" || Array.isArray(value)) {
    throw new AuthApiError("invalidField", {
      message: "additionalFields must be an object."
    })
  }

  const validated: AdditionalFieldValues = {}

  for (const [fieldName, fieldValue] of Object.entries(
    value as Record<string, unknown>
  )) {
    if (fieldValue === undefined) continue

    const declaredType = schema[fieldName]
    if (!declaredType) {
      throw new AuthApiError("invalidField", {
        message: `Unknown field: ${fieldName}.`
      })
    }

    if (typeof fieldValue !== declaredType) {
      throw new AuthApiError("invalidField", {
        message: `Field ${fieldName} must be a ${declaredType}.`
      })
    }

    validated[fieldName] = fieldValue as string | number | boolean
  }

  return validated
}
