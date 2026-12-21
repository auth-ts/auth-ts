import { createAuth } from "@auth-ts/auth";
import { env } from "cloudflare:workers";

export const auth = createAuth({
  database: env.DB,
  clientIPAddressHeader: "CF-Connecting-IP",
  requestIdHeader: "CF-Ray",
});
