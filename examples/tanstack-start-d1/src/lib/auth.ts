import { createAuth } from "@auth-ts/auth";
import { database } from "./database";

export const auth = createAuth({
  database,
  clientIPAddressHeader: "CF-Connecting-IP",
  requestIdHeader: "CF-Ray",
});
