import { useState } from "react"
import { getErrorMessage } from "./messages"

function formatRecoveryCode(recoveryCode: string): string {
  return recoveryCode.match(/.{4}/g)!.join("-")
}

// They can't be shown again, so people have to say they saved them.
export function RecoveryCodes({
  recoveryCodes,
  onContinue
}: {
  recoveryCodes: string[]
  onContinue: () => void
}) {
  const [copied, setCopied] = useState(false)
  const [saved, setSaved] = useState(false)
  const formattedRecoveryCodes = recoveryCodes.map(formatRecoveryCode)

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formattedRecoveryCodes.join("\n"))
      setCopied(true)
    } catch (error) {
      console.error(error)
      alert(getErrorMessage("unexpected_error"))
    }
  }

  return (
    <>
      <p>
        If you can't complete two-step verification or lose your passkeys, you can use one of these
        codes to get back into your account. Each code works once. Save them somewhere safe, away
        from your password and passkeys. We won't show them again.
      </p>
      <ul id="recovery-codes-list">
        {formattedRecoveryCodes.map((recoveryCode) => (
          <li key={recoveryCode}>{recoveryCode}</li>
        ))}
      </ul>
      <div id="recovery-codes-controls">
        <button id="copy-recovery-codes-button" className="link-button" onClick={handleCopy}>
          {copied ? "Copied" : "Copy"}
        </button>
        <a
          id="download-recovery-codes-link"
          className="link-button"
          download="recovery-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${formattedRecoveryCodes.join("\n")}\n`)}`}
        >
          Download
        </a>
      </div>
      <label id="recovery-codes-saved">
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />
        I saved my recovery codes
      </label>
      <button
        id="recovery-codes-continue-button"
        className="block-button"
        disabled={!saved}
        onClick={onContinue}
      >
        Continue
      </button>
    </>
  )
}
