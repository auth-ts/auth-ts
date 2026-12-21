// All documentation pages share the same TanStack Router splat route.
export function docsLink(slug = "") {
  return { to: "/docs/$", params: { _splat: slug } } as const
}
