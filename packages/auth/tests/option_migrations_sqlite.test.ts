import { testOptionMigrations } from "./helpers/option_migrations"

testOptionMigrations("sqlite", "1.0", { plural: true, camelCase: true })
