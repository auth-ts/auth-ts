/** Log levels in increasing verbosity. `"silent"` disables logging entirely. */
export type LogLevel = "silent" | "error" | "warn" | "info" | "debug"

/** A log sink. It never receives headers. */
export type Logger = (
  level: Exclude<LogLevel, "silent">,
  message: string,
  data?: Record<string, unknown>
) => void

/** The logging surface handed to internals — one method per level, already filtered. */
export interface LeveledLogger {
  error(message: string, data?: Record<string, unknown>): void
  warn(message: string, data?: Record<string, unknown>): void
  info(message: string, data?: Record<string, unknown>): void
  debug(message: string, data?: Record<string, unknown>): void
}

const LEVEL_RANK: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4
}

/** A caught error's type, never its text. */
export function errorName(error: unknown) {
  return error instanceof Error ? error.name : typeof error
}

const jsonSink: Logger = (level, message, data) =>
  console[level](
    JSON.stringify({
      level,
      timestamp: Math.floor(Date.now() / 1000),
      message,
      ...data
    })
  )

/** Level-filtered logger; `context` rides every line. */
export function createLogger(
  logLevel: LogLevel = "warn",
  logger: Logger = jsonSink,
  context?: Record<string, unknown>
) {
  const threshold = LEVEL_RANK[logLevel]

  const emit =
    (level: Exclude<LogLevel, "silent">) =>
    (message: string, data?: Record<string, unknown>) => {
      if (LEVEL_RANK[level] > threshold) return
      logger(level, message, context ? { ...context, ...data } : data)
    }

  return {
    error: emit("error"),
    warn: emit("warn"),
    info: emit("info"),
    debug: emit("debug")
  }
}
