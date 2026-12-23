import { testOptionMigrations } from "./helpers/option_migrations"

testOptionMigrations("sqlite", "0.45", { plural: true, camelCase: true })
