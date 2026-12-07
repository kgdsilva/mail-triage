import Link from 'next/link'
import { PageHelp } from '@/components/page-help'
import { prisma } from '@/server/db/client'
import { countNotFiled, countUnreviewed, listForReview } from '@/server/documents'
import { countUnread } from '@/server/actions/ai'
import { requireTriage } from '@/server/session'
import { ReviewTable, type ReviewRow } from '@/components/review-table'
import { RunReader } from '@/components/run-reader'
import { AutoApplyToggle } from '@/components/auto-apply-toggle'
import { DuplicateSweep } from '@/components/duplicate-sweep'
import { KeyShape } from '@/components/key-shape'
import { duplicateCounts } from '@/server/duplicates'
import { visibleEntityIds } from '@/server/scope'
import { aiConfigured } from '@/server/ai/read-document'
import { MAX_READ_ATTEMPTS, autoApplyEnabled } from '@/server/ai/suggest'

export const dynamic = 'force-dynamic'

/**
 * The batch sweep. A table rather than one card at a time, because the question here is
 * "what came in and what is it?" — which is answered faster seeing a whole entity's mail
 * at once than one document at a time.
 *
 * Classify remains the screen for filling a document in properly. This one only decides.
 */
export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string; entity?: string; removed?: string }>
}) {
  const session = await requireTriage()
  const { show, entity, removed } = await searchParams
  /*
   * "All" was this screen's third tab: every document, decided or not, which is the
   * Master log with fewer filters and no way to search it. It is now a link there.
   * The flag stays, because the export and an old ?show=all link still reach it.
   */
  const includeDecided = show === 'all'
  const notFiledOnly = show === 'notfiled'

  const [rows, entities] = await Promise.all([
    listForReview(session.companyGroupId, {
      includeDecided,
      notFiledOnly,
      entityId: entity || null,
    }),
    prisma.entity.findMany({
      where: { companyGroupId: session.companyGroupId, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, code: true, legalName: true },
    }),
  ])

  // Grouped by entity, which is how a batch is actually thought about — "what did CP
  // get this month". Documents whose entity guess failed group together at the end so
  // they are impossible to overlook.
  const byEntity = new Map<string, { entityId: string | null; code: string | null; name: string; index: number; rows: ReviewRow[] }>()
  for (const d of rows) {
    const key = d.entity?.id ?? 'none'
    if (!byEntity.has(key)) {
      byEntity.set(key, {
        entityId: d.entity?.id ?? null,
        code: d.entity?.code ?? null,
        name: d.entity?.legalName ?? 'Entity not identified',
        index: d.entity?.sortOrder ?? 0,
        rows: [],
      })
    }
    byEntity.get(key)!.rows.push(toRow(d))
  }
  const groups = [...byEntity.values()].sort((a, b) => {
    if (a.entityId === null) return 1
    if (b.entityId === null) return -1
    return a.index - b.index
  })

  // Both counts come from the same queries the nav badge uses, so the number on the tab
  // and the number over the menu can never tell different stories.
  const [pendingCount, notFiledCount] = await Promise.all([
    countUnreviewed(session.companyGroupId),
    countNotFiled(session.companyGroupId),
  ])

  // Identical files already in the log. Counted here rather than inside the table: it is
  // a property of the whole log, not of this filter's rows, so it must not change when
  // somebody narrows the view to one entity.
  const dupes = await duplicateCounts(session.companyGroupId, await visibleEntityIds(session))

  const justRemoved = Number.parseInt(removed ?? '', 10) || 0

  const aiAvailable = aiConfigured()
  const autoApply = aiAvailable ? await autoApplyEnabled(session.companyGroupId) : false
  // One source for both numbers, so the button and the rows cannot disagree about
  // whether there is anything left to read.
  const { unread, unreadable } = aiAvailable
    ? await countUnread()
    : { unread: 0, unreadable: 0 }

  return (
    <div className="space-y-4">
      {/* Title and the one action that starts work share a line: the screen exists to
          be swept, and the button that fills it should not be three cards down. */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-[22px] font-bold tracking-tight text-navy-900">Review</h1>
        {aiAvailable && (
          <RunReader initialUnread={unread} unreadable={unreadable} enabledHint={autoApply} />
        )}
        {aiAvailable && (
          <div className="ml-auto">
            <AutoApplyToggle enabled={autoApply} />
          </div>
        )}
      </header>

      <PageHelp topic="review" />

      {/*
        Silent while the key looks right. It speaks only when the shape of the value is
        itself the explanation — which is the case the reader's own error message cannot
        distinguish from a revoked key.
      */}
      <KeyShape />

      {/* Said once, after the sweep, and gone on the next navigation. */}
      {justRemoved > 0 && (
        <p className="rounded-xl border border-ok-700 bg-ok-100 px-4 py-2.5 text-[13px] text-emerald-900">
          Removed {justRemoved} duplicate{justRemoved === 1 ? '' : 's'}.{' '}
          <Link href="/log?deleted=1" className="underline">
            See them, or put any back
          </Link>
        </p>
      )}

      <DuplicateSweep removable={dupes.removable} heldBack={dupes.heldBack} />

      {/* One bar. Two questions — what to show, and whose — on one line each. */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-line py-2.5 text-xs">
        <span className="flex items-center gap-1.5">
          <Tab
            href={buildHref({ entity })}
            active={!includeDecided && !notFiledOnly}
            label={`Needs a look ${pendingCount}`}
          />
          <Tab
            href={buildHref({ entity, show: 'notfiled' })}
            active={notFiledOnly}
            label={`Not filed ${notFiledCount}`}
          />
          {/* The old "All" tab, as what it always was: a way into the log. */}
          <Link
            href={entity ? `/log?entity=${entity}` : '/log'}
            className="rounded-full px-2.5 py-1 font-semibold text-subtle underline transition-colors hover:text-navy-700"
          >
            Everything, in the log
          </Link>
        </span>

        <span className="flex items-center gap-1.5">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-subtle">
            Company
          </span>
          <Tab href={buildHref({ show })} active={!entity} label="All" />
          {entities.map((e) => (
            <Tab
              key={e.id}
              href={buildHref({ show, entity: e.id })}
              active={entity === e.id}
              label={e.code}
            />
          ))}
        </span>
      </div>

      {notFiledOnly && (
        <p className="text-[12.5px] text-gold-800">
          Decided, but with no final name or no folder — so never actually filed. Open one
          to finish it.
        </p>
      )}

      <ReviewTable
        groups={groups}
        showingDecided={includeDecided || notFiledOnly}
        entities={entities}
      />
    </div>
  )
}

function buildHref(params: { show?: string; entity?: string }) {
  const sp = new URLSearchParams()
  if (params.show) sp.set('show', params.show)
  if (params.entity) sp.set('entity', params.entity)
  const q = sp.toString()
  return q ? `/review?${q}` : '/review'
}

function Tab({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={`rounded-full border px-2.5 py-1 font-semibold transition-colors ${
        active
          ? 'border-navy-700 bg-navy-700 text-white active:bg-navy-900'
          : 'border-line text-muted hover:border-navy-500 hover:bg-navy-50 hover:text-navy-700 active:bg-navy-100'
      }`}
    >
      {label}
    </Link>
  )
}

function toRow(d: Awaited<ReturnType<typeof listForReview>>[number]): ReviewRow {
  return {
    id: d.id,
    originalFilename: d.originalFilename,
    finalFilename: d.finalFilename,
    summaryNote: d.summaryNote,
    amount: d.amount == null ? null : String(d.amount),
    documentDate: d.documentDate ? d.documentDate.toISOString().slice(0, 10) : null,
    disposition: d.disposition,
    dispositionReason: d.dispositionReason,
    actionKind: d.actionKind,
    hasFile: Boolean(d.storageKey),
    // "Filed" means it has a final name and a home, which a quick decision never sets.
    isFiled: Boolean(d.storageFolderId && d.finalFilename),
    entityId: d.entity?.id ?? null,
    entityCode: d.entity?.code ?? null,
    entityName: d.entity?.legalName ?? null,
    entityIndex: d.entity?.sortOrder ?? 0,
    typeCode: d.documentType?.code ?? null,
    typeLabel: d.documentType?.label ?? null,
    vendorName: d.vendor?.name ?? null,
    batchLabel: d.batch?.label ?? null,
    duplicateOfId: d.linksFrom[0]?.toDocumentId ?? null,
    readError:
      d.aiSuggestion === null && d.aiReadAttempts >= MAX_READ_ATTEMPTS ? d.aiReadError : null,
    ai: toAi(d.aiSuggestion),
  }
}

/**
 * What the reader concluded, or nothing.
 *
 * A failed read is no longer written here — it is counted on the document instead — so
 * this only has to be defensive about shape, not about error markers pretending to be
 * suggestions.
 */
function toAi(raw: unknown): ReviewRow['ai'] {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Record<string, unknown>
  if (typeof s.disposition !== 'string' || typeof s.rationale !== 'string') return null
  return {
    disposition: s.disposition,
    dispositionReason: typeof s.dispositionReason === 'string' ? s.dispositionReason : null,
    rationale: s.rationale,
    confidence: typeof s.confidence === 'number' ? s.confidence : 0,
    decisionConfidence:
      typeof s.decisionConfidence === 'number' ? s.decisionConfidence : 0,
    ambiguous: s.ambiguous === true,
    needs: s.needs === 'entity' ? 'entity' : null,
  }
}
