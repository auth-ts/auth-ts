import { useQuery } from "@tanstack/react-query"

import { getUser } from "../lib/data"

export function useUser() {
  // Signed out must not wait on retries
  return useQuery({
    queryKey: ["user"],
    queryFn: () => getUser(),
    retry: false
  })
}
