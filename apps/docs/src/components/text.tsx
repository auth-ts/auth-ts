import { Link } from "@tanstack/react-router"
import { Fragment, type ReactNode } from "react"
import { docsLink } from "~/lib/links"

const pattern = /(`[^`]+`|\*\*.+?\*\*|\[.+?\]\([^)]+\))/

function renderPart(part: string): ReactNode {
  if (part.startsWith("`")) return <code>{part.slice(1, -1)}</code>

  if (part.startsWith("**"))
    return (
      <strong>
        <Text>{part.slice(2, -2)}</Text>
      </strong>
    )

  const [, label, url] = /^\[(.+?)\]\((.+)\)$/.exec(part)!
  const [path, hash] = url.split("#")

  return path.startsWith("/docs/") ? (
    <Link {...docsLink(path.slice("/docs/".length))} hash={hash}>
      <Text>{label}</Text>
    </Link>
  ) : (
    <a href={url}>
      <Text>{label}</Text>
    </a>
  )
}

/** Shows the `code`, **bold** and [links](/docs/database) in the text of a setup. */
export function Text({ children }: { children: string }) {
  return children
    .split(pattern)
    .map((part, i) => <Fragment key={i}>{i % 2 ? renderPart(part) : part}</Fragment>)
}
