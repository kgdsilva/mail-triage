/**
 * Splitting a batch into groups the platform will actually accept.
 *
 * Only used when the browser could not reach object storage and the files have to go
 * through the server instead. A serverless function's request body is capped at 4.5 MB
 * on every plan — not by us, and not negotiable — so a day's post has to arrive as
 * several requests. Anything over the cap on its own cannot go this way at all, and is
 * named rather than dropped.
 *
 * Pure, and separate from the form, because the arithmetic is the part worth being sure
 * about: a group that creeps over the cap fails the whole group, and a loop that never
 * advances hangs the upload.
 */
export function groupForRelay<T extends { name: string; size: number }>(
  files: T[],
  limit: number,
): { groups: T[][]; tooBig: T[] } {
  const tooBig: T[] = []
  const groups: T[][] = []
  let group: T[] = []
  let bytes = 0

  for (const file of files) {
    if (file.size > limit) {
      tooBig.push(file)
      continue
    }
    // A group always takes at least one file, so this can never loop without advancing.
    if (group.length > 0 && bytes + file.size > limit) {
      groups.push(group)
      group = []
      bytes = 0
    }
    group.push(file)
    bytes += file.size
  }
  if (group.length > 0) groups.push(group)

  return { groups, tooBig }
}
