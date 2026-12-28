// true is the option with its defaults, and false is the same as { enabled: false }. Both are different
// from leaving it out, because the tables of an option that is off stay.
export type Feature<Options extends { enabled?: boolean }> = boolean | Options

export function resolveFeature<Options extends { enabled?: boolean }>(
  name: string,
  option: Feature<Options> | undefined
): Options | { enabled?: boolean } | undefined {
  // JavaScript can also pass null.
  if (!isFeatureConfigured(option)) {
    return undefined
  }

  if (typeof option === "boolean") {
    return option ? {} : { enabled: false }
  }

  if (typeof option !== "object") {
    throw new Error(`${name} must be true, false or an object`)
  }

  return option
}

/** Whether the app has the option at all, even while it's off. The tables only depend on this. */
export function isFeatureConfigured(option: unknown): boolean {
  return option !== undefined && option !== null
}
