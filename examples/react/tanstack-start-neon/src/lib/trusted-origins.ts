export const TRUSTED_ORIGINS =
  process.env.NODE_ENV === "development"
    ? ["http://localhost:3001"]
    : ["https://authts.dev"]
