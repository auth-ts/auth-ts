import type { ComponentProps } from "react"
import { runAction } from "./run-action"

interface FieldFormProps extends Omit<ComponentProps<"input">, "onSubmit"> {
  label: string
  button: string
  /** Gets what was typed. Returns a message if it didn't work. */
  onSubmit: (value: string) => Promise<string | void>
}

export function FieldForm({ label, button, onSubmit, ...input }: FieldFormProps) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const value = String(new FormData(event.currentTarget).get("value"))
        void runAction(() => onSubmit(value))
      }}
    >
      <label>
        {label} <input {...input} name="value" required />
      </label>
      <button>{button}</button>
    </form>
  )
}
