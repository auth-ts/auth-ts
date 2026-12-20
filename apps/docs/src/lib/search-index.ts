// .json extension makes Cloudflare compress it.
export const SEARCH_INDEX_URL = import.meta.env.DEV
  ? "/api/search"
  : "/api/search.json"
