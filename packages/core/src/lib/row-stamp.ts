/** A stored stamp MAY hold microseconds. */
export const unchangedSince = (read: Date) => ({
  gt: new Date(read.getTime() - 1),
  lt: new Date(read.getTime() + 1)
})

/** Equal stamps would hide a write. */
export const stampAfter = (read: Date) =>
  new Date(Math.max(Date.now(), read.getTime() + 1))
