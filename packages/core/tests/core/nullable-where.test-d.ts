import { describe, expectTypeOf, it } from "vitest"
import type {
  AdditionalFieldsSchema,
  AuthWhere
} from "../../src/core/auth-database"

type UsersWhere = AuthWhere<"date", AdditionalFieldsSchema, "users">

describe("AuthWhere null matches on users", () => {
  it("permits the null match core sends to fill an empty profile", () => {
    const fill: UsersWhere = {
      name: { eq: null },
      image: { eq: null },
      primaryUserId: { eq: null }
    }
    expectTypeOf(fill).toEqualTypeOf<UsersWhere>()
  })

  it("refuses a null match on a column that is never null", () => {
    // @ts-expect-error ids are never null
    const id: UsersWhere = { id: { eq: null } }
    // @ts-expect-error types are never null
    const type: UsersWhere = { type: { eq: null } }
    expectTypeOf([id, type]).toEqualTypeOf<UsersWhere[]>()
  })
})
