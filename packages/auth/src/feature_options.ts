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

  // Others, such as a list or a class with getters, would look like they leave everything at its default.
  if (!isPlainObject(option)) {
    throw new Error(`${name} must be true, false or an object`)
  }

  checkSwitch(`${name}.enabled`, (option as Options).enabled)
  return option
}

// Only compares with null, because the object can come from another realm with its own Object.prototype.
function isPlainObject(value: unknown): value is object {
  if (typeof value !== "object" || value === null) {
    return false
  }

  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || Object.getPrototypeOf(prototype) === null
}

/** A value such as "false" from an environment variable would otherwise count as on. */
export function checkSwitch(name: string, value: unknown): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new Error(`${name} must be true or false`)
  }
}

/** Whether the app has the option at all, even while it's off. The tables only depend on this. */
export function isFeatureConfigured(option: unknown): boolean {
  return option !== undefined && option !== null
}
