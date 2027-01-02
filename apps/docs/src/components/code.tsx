import { Check, Copy } from "@gravity-ui/icons"
import { useEffect, useRef, useState } from "react"

export function CopyButton({ text, label = "Copy code" }: { text: string; label?: string }) {
  const [result, set] = useState<{ text: string; copied: boolean }>()
  const attempts = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Another file or other choices can replace the text while the button stays.
  const current = result?.text === text ? result : undefined

  useEffect(
    () => () => {
      attempts.current++
      clearTimeout(timer.current)
    },
    []
  )

  async function copy() {
    const attempt = ++attempts.current
    clearTimeout(timer.current)
    set(undefined)
    let copied = true

    try {
      // Undefined without HTTPS, which also ends up below.
      await navigator.clipboard.writeText(text)
    } catch {
      copied = false
    }

    // The browser can take a while to ask for permission.
    if (attempt !== attempts.current) return
    set({ text, copied })
    timer.current = setTimeout(() => set(undefined), copied ? 2000 : 6000)
  }

  return (
    <button className="copy" type="button" onClick={copy} aria-label={label} title={label}>
      {current?.copied ? <Check /> : <Copy />}
      <span role="status">
        {current ? (current.copied ? "Copied" : "Couldn’t copy. Select the code instead.") : ""}
      </span>
    </button>
  )
}

// Tokenize small interactive samples without shipping a highlighter.
function highlight(code: string) {
  const pattern =
    /((?<!:)\/\/[^\n]*|"(?:[^"\\]|\\.)*"|'[^'\n]*'|`[^`]*`|\b(?:import|export|type|from|function|return|new|async|await|const|if|throw|true|false)\b|[\w$]+(?=\())/g

  return code.split(pattern).map((word, i) =>
    i % 2 ? (
      <span
        key={i}
        className={
          word.startsWith("//")
            ? "comment"
            : /^[`'"]/.test(word)
              ? "literal"
              : /^(import|export|type|from|function|return|new|async|await|const|if|throw|true|false)$/.test(
                    word
                  )
                ? "keyword"
                : "method"
        }
      >
        {word}
      </span>
    ) : (
      word
    )
  )
}

export function Code({ code, title }: { code: string; title?: string }) {
  return (
    <div className="snippet not-prose">
      {title && <div className="filename">{title}</div>}
      <CopyButton text={code} label={title ? "Copy " + title : undefined} />
      <pre tabIndex={0}>
        <code>{highlight(code)}</code>
      </pre>
    </div>
  )
}
