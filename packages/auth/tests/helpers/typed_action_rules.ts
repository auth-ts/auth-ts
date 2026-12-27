import { actionRules, type CheckedActionRules } from "../../src/action_definitions"

// Only compiled. These are the mistakes TypeScript has to find in the rules of an action.
declare function check<const T>(rules: T & CheckedActionRules<T>): void

const { confirm_passkey_deletion: _, ...others } = actionRules
const withRule = <const T>(rule: T) => ({ ...others, confirm_passkey_deletion: rule })

const methods = ["passkey"] as const
const options = null
const success = ["passkeyDeletionSessionToken"] as const

check(actionRules)
check(withRule({ methods, options, ends: { success } }))
check(withRule({ methods, options, ends: { success, error: { last_signin_method: success } } }))

// @ts-expect-error every action needs an entry
check(others)
// @ts-expect-error there's no action with that name
check({ ...actionRules, confirm_passkey_removal: actionRules.confirm_passkey_deletion })
// @ts-expect-error say null when it needs no option
check(withRule({ methods, ends: { success } }))
// @ts-expect-error unknown method
check(withRule({ methods: ["passkeys"], options, ends: { success } }))
// @ts-expect-error unknown option
check(withRule({ methods, options: ["passkey"], ends: { success } }))
// @ts-expect-error unknown cookie on success
check(withRule({ methods, options, ends: { success: ["passkeySessionToken"] } }))
// @ts-expect-error unknown cookie on an error
check(withRule({ methods, options, ends: { success, error: { conflict: ["passkeyToken"] } } }))
// @ts-expect-error unknown error
check(withRule({ methods, options, ends: { success, error: { last_method: success } } }))
// @ts-expect-error also next to a valid one
check(withRule({ methods, options, ends: { success, error: { conflict: [], oops: [] } } }))
// @ts-expect-error only other actions return this error
check(withRule({ methods, options, ends: { success, error: { passkey_not_found: success } } }))
// @ts-expect-error misspelled key
check(withRule({ methods, options, ends: { success, errors: { conflict: success } } }))
