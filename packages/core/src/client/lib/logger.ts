/** Log levels in increasing verbosity. `"silent"` disables logging entirely. */
export type LogLevel = "silent" | "error" | "warn" | "info" | "debug"

/** A log sink. Tokens are never passed to it. */
export type Logger = (
  level: Exclude<LogLevel, "silent">,
  message: string,
  data?: Record<string, unknown>
) => void

/** Level-filtered logging methods. */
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

const consoleSink: Logger = (level, message, data) => {
  const line = `[auth-ts] ${message}`
  if (level === "error") console.error(line, data ?? "")
  else if (level === "warn") console.warn(line, data ?? "")
  else if (level === "info") console.info(line, data ?? "")
  else console.debug(line, data ?? "")
}

/** Builds the level-filtered logger. */
export function createLogger(
  logLevel: LogLevel = "error",
  logger: Logger = consoleSink
): LeveledLogger {
  const threshold = LEVEL_RANK[logLevel]

  const emit =
    (level: Exclude<LogLevel, "silent">) =>
    (message: string, data?: Record<string, unknown>) => {
      if (LEVEL_RANK[level] > threshold) return
      logger(level, message, data)
    }

  return {
    error: emit("error"),
    warn: emit("warn"),
    info: emit("info"),
    debug: emit("debug")
  }
}
