import { Check, Copy } from "@gravity-ui/icons"
import { useState } from "react"

export function CopyButton({ text, label = "Copy code" }: { text: string; label?: string }) {
  const [state, set] = useState<"idle" | "done" | "failed">("idle")

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      set("done")
    } catch {
      set("failed")
    }

    setTimeout(() => set("idle"), 2000)
  }

  return (
    <button className="copy" type="button" onClick={copy} aria-label={label} title={label}>
      {state === "done" ? <Check /> : <Copy />}
      <span aria-live="polite">
        {state === "failed" ? "Select and copy manually" : state === "done" ? "Copied" : ""}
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
      <CopyButton text={code} />
      <pre tabIndex={0}>
        <code>{highlight(code)}</code>
      </pre>
    </div>
  )
}
