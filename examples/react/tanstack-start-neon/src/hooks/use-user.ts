import { useQuery } from "@supabase-cache-helpers/postgrest-react-query"

import { client } from "../lib/client"

export function useUser() {
  // Signed out must not wait on retries
  return useQuery(
    client
      .from("users")
      .select("id,emailAddress,phoneNumber,name,image,type")
      .single()
      .retry(false)
  )
}
