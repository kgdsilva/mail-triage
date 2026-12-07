/**
 * Clears the spend category off documents that cannot have one.
 *
 * ---------------------------------------------------------------------------
 * What went wrong
 * ---------------------------------------------------------------------------
 *
 * A category here means a *spend* category. A cheque this office received is money
 * arriving, and spam is not money at all, so for both of them the only honest answer is
 * none — which is why `needsCategoryWhere` in server/categorise.ts skips both types
 * today, and why `NOT_MONEY_TYPE_CODES` exists.
 *
 * It did not skip them on the first backfill. The reader was asked an unanswerable
 * question several hundred times and answered it, and those answers are still on the
 * rows. Every total that groups by category counts them — quietly, and in the direction
 * that makes spending look higher, because a cheque received is added to money spent.
 *
 * The queue was fixed; the rows it had already written were not. This is that cleanup.
 *
 * ---------------------------------------------------------------------------
 * Running it
 * ---------------------------------------------------------------------------
 *
 *   npx tsx scripts/clear-not-money-categories.ts                       # counts, writes nothing
 *   npx tsx scripts/clear-not-money-categories.ts --production          # counts, on production
 *   npx tsx scripts/clear-not-money-categories.ts --production --apply  # clears them there
 *
 * It goes through scripts/db-target.ts first, so it prints which database it is about
 * to touch and refuses production unless ALLOW_PRODUCTION_DB=1 is set.
 *
 * A dry run is the default because the category it removes is not recoverable from the
 * row afterwards — it is recoverable from the event this writes, which is the point of
 * writing one.
 */

import 'dotenv/config'
import { checkTarget, requireSafeTarget, resolve } from './db-target'

/** The two types that can never carry a spend category. Kept in step with server/money.ts. */
const NOT_MONEY = ['CHECK', 'SPAM']

/*
 * Only the flags this understands.
 *
 * An unknown one is refused rather than ignored, because the first version of this
 * script shipped without --production and ignoring it silently is exactly what happened
 * next: the flag was typed, meant, and dropped, and the run reported on the development
 * branch while saying nothing about it. A flag that does nothing is worse than a flag
 * that does not exist.
 */
const KNOWN = ['--apply', '--production', '--allow-production']
const unknown = process.argv.slice(2).filter((a) => a.startsWith('-') && !KNOWN.includes(a))
if (unknown.length > 0) {
  console.error(`  Unknown flag: ${unknown.join(' ')}`)
  console.error(`  This script takes ${KNOWN.join(', ')}.`)
  process.exit(1)
}

const apply = process.argv.includes('--apply')

/*
 * `--production` points this at PRODUCTION_DATABASE_URL instead of DATABASE_URL.
 *
 * The alternative is `DATABASE_URL=$PRODUCTION_DATABASE_URL npx tsx ...`, which puts
 * the production password on a command line and into the shell history. Naming the
 * variable here keeps the secret in .env, where it already lives.
 *
 * It has to be set before the Prisma client loads, since that module reads DATABASE_URL
 * as it is imported — hence the require() below rather than a top-level import, which
 * would be hoisted above this.
 */
if (process.argv.includes('--production')) {
  const url = resolve('PRODUCTION_DATABASE_URL', 'cli').value
  if (!url) {
    console.error('  PRODUCTION_DATABASE_URL is not set in .env.')
    process.exit(1)
  }
  process.env.DATABASE_URL = url
  process.env.DIRECT_URL = url
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { prisma } = require('../src/server/db/client') as typeof import('../src/server/db/client')

/*
 * The guard refuses on a write, not on a read.
 *
 * A dry run changes nothing, and making it ask for ALLOW_PRODUCTION_DB teaches you to
 * set that flag by reflex before you have seen a single number — which is the habit the
 * guard exists to prevent. It still prints the host either way, because seeing the host
 * is the part that actually stops the accident.
 */
if (apply) requireSafeTarget('clear the spend category on cheques and spam')
else checkTarget('count cheques and spam carrying a spend category')

async function main() {
  const rows = await prisma.document.findMany({
    where: {
      deletedAt: null,
      categoryId: { not: null },
      documentType: { code: { in: NOT_MONEY } },
    },
    select: {
      id: true,
      finalFilename: true,
      originalFilename: true,
      amount: true,
      isDemo: true,
      documentType: { select: { code: true } },
      category: { select: { id: true, name: true } },
      entity: { select: { code: true } },
      /*
       * Who put the category there.
       *
       * The totals alone cannot answer it, and that is the whole question: a machine
       * that was asked something unanswerable should be overruled, and a person who
       * filed a cheque under Title & settlement should not. The app records both the
       * same way — a categorised or recategorised event — and the `via` inside it is
       * what separates them.
       */
      events: {
        where: { action: { in: ['categorised', 'recategorised'] } },
        select: { action: true, toValue: true, actorUserId: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'asc' },
  })

  if (rows.length === 0) {
    console.log('  Nothing to do: no cheque or spam carries a spend category.')
    return
  }

  /*
   * Printed as a breakdown rather than a total, because the total alone cannot tell you
   * whether this is the known backfill mistake or something else. "123 of them say
   * Other" is the shape of a machine that was asked a question it could not answer;
   * a spread across fifteen real categories would mean somebody had been filing them by
   * hand, and this script would be wrong to run.
   */
  const byCategory = new Map<string, number>()
  const byType = new Map<string, number>()
  const byOrigin = new Map<string, number>()
  let demo = 0
  let withAmount = 0

  /**
   * The most recent categorisation event's `via`, which is what actually put the
   * category on the row. No event at all means the category predates the event trail —
   * an import — and that is reported as its own thing rather than guessed at.
   */
  const originOf = (r: (typeof rows)[number]) => {
    const latest = r.events[0]
    if (!latest) return 'no event (imported)'
    const via = (latest.toValue as { via?: string } | null)?.via
    return via ?? (latest.actorUserId ? 'a person, no via recorded' : 'unknown')
  }

  /** Set by a person, in the app. These are never touched. */
  const isByHand = (r: (typeof rows)[number]) => originOf(r) === 'by_hand'

  for (const r of rows) {
    const key = r.category?.name ?? '(none)'
    byCategory.set(key, (byCategory.get(key) ?? 0) + 1)
    const t = r.documentType?.code ?? '(no type)'
    byType.set(t, (byType.get(t) ?? 0) + 1)
    const o = originOf(r)
    byOrigin.set(o, (byOrigin.get(o) ?? 0) + 1)
    if (r.isDemo) demo += 1
    if (r.amount !== null) withAmount += 1
  }

  const handFiled = rows.filter(isByHand)
  const clearable = rows.filter((r) => !isByHand(r))

  console.log(`  ${rows.length} document(s) carry a spend category they cannot have.`)
  console.log('')
  console.log('  By type')
  for (const [code, n] of [...byType].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(5)}  ${code}`)
  }
  console.log('')
  console.log('  By category')
  for (const [name, n] of [...byCategory].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(5)}  ${name}`)
  }
  console.log('')
  console.log('  By origin — who put the category there')
  for (const [name, n] of [...byOrigin].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(5)}  ${name}`)
  }
  console.log('')
  console.log(`  ${withAmount} of them carry an amount, which is what the category totals add up.`)
  if (demo > 0) console.log(`  ${demo} are demo rows.`)
  console.log('')
  console.log('  First five')
  for (const r of rows.slice(0, 5)) {
    const name = r.finalFilename ?? r.originalFilename
    console.log(`    ${r.entity?.code ?? '--'}  ${r.category?.name}  ${name}`)
  }
  console.log('')

  if (handFiled.length > 0) {
    console.log(`  ${handFiled.length} were filed by a person in the app and will be left alone.`)
    for (const r of handFiled.slice(0, 10)) {
      console.log(`    kept  ${r.category?.name}  ${r.finalFilename ?? r.originalFilename}`)
    }
    console.log('')
  }

  if (!apply) {
    console.log(`  Dry run. Nothing was changed. --apply would clear ${clearable.length}.`)
    return
  }

  if (clearable.length === 0) {
    console.log('  Every one of them was filed by a person. Nothing to clear.')
    return
  }

  /*
   * One transaction per document rather than one updateMany, because each row needs its
   * own event carrying the category that was removed. `updateMany` cannot write them,
   * and a mass update with no trail would leave the log unable to answer "what was this
   * filed as before" — which is the one question somebody will ask if a total moves.
   *
   * `via: 'by_hand'` is what the app writes for a person's own correction, and it is
   * what keeps a later automatic pass from overwriting it. This is a correction made on
   * a person's instruction, so it carries the same weight.
   */
  let done = 0
  for (const r of clearable) {
    await prisma.$transaction(async (tx) => {
      await tx.document.update({ where: { id: r.id }, data: { categoryId: null } })
      await tx.documentEvent.create({
        data: {
          documentId: r.id,
          actorUserId: null,
          action: 'recategorised',
          toValue: {
            category: null,
            via: 'by_hand',
            wasCategory: r.category?.name ?? null,
            wasSetBy: originOf(r),
            why: `a ${r.documentType?.code} cannot carry a spend category`,
          },
        },
      })
    })
    done += 1
    if (done % 25 === 0) console.log(`    ${done}/${clearable.length}`)
  }

  console.log('')
  console.log(`  Cleared ${done}. Each one carries an event saying what it was filed as.`)
}

main()
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
