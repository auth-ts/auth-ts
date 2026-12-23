import { testOptionMigrations } from "./helpers/option_migrations"

testOptionMigrations("sqlite", { plural: true, camelCase: true })
