// true is the option with its defaults, and false is the same as { enabled: false }. Both are different
// from leaving it out, because the tables of an option that is off stay.
export type Feature<Options extends { enabled?: boolean }> = boolean | Options

/** The same as `resolveFeature`, without looking at what is in it. */
export function getFeatureOptions<Options extends { enabled?: boolean }>(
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

  // Others, such as an array or a Map, would look like an object that leaves everything at its default.
  if (Object.prototype.toString.call(option) !== "[object Object]") {
    throw new Error(`${name} must be true, false or an object`)
  }

  return option
}

export function resolveFeature<Options extends { enabled?: boolean }>(
  name: string,
  option: Feature<Options> | undefined
): Options | { enabled?: boolean } | undefined {
  const options = getFeatureOptions(name, option)
  checkSwitch(`${name}.enabled`, options?.enabled)
  return options
}

/**
 * The names of everything that reading an option can find, so also what isn't enumerable and what it
 * inherits, such as a getter of a class. It doesn't read them.
 */
export function getOptionNames(options: object): string[] {
  const names = new Set<string>()

  for (
    let object: object | null = options;
    object !== null;
    object = Object.getPrototypeOf(object)
  ) {
    for (const name of Object.getOwnPropertyNames(object)) {
      // Every object inherits these, such as constructor. As one of its own, it's a mistake.
      if (object === options || !(name in Object.prototype)) {
        names.add(name)
      }
    }
  }

  return [...names]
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
