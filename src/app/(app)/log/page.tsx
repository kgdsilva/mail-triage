import Link from 'next/link'
import { PageHelp } from '@/components/page-help'
import { ChevronRight, Copy, FileQuestion, Search, Trash2, Undo2 } from 'lucide-react'
import { DispositionBadge, DueBadge, EntityBadge, StatusBadge, formatDate, formatMoney } from '@/components/badges'
import { documentTypeIcon, documentTypeInk } from '@/lib/theme'
import { LogFilters } from '@/components/log-filters'
import { parseFilters } from '@/lib/filters'
import { prisma } from '@/server/db/client'
import { approverIndex, settlerName } from '@/server/destinations'
import { TURN_TONE, whoseTurn } from '@/lib/whose-turn'
import { countByEntity, countByType, listDocuments } from '@/server/documents'
import { deleteDocument, restoreDocument } from '@/server/actions/documents'
import { redirect } from 'next/navigation'
import { canSearchArchive, canSeeWholeLog, canTriage, homeOf, requireSession } from '@/server/session'
import { visibleEntityIds } from '@/server/scope'
import { PeekRow } from '@/components/pdf-peek'
import { CategoryCell } from '@/components/category-cell'
import { BackLink } from '@/components/back'
import { BTN } from '@/lib/theme'

export const dynamic = 'force-dynamic'

/**
 * The nine facts, the remove button, and the chevron that opens the document.
 * `PeekRow` spans this many cells when it expands.
 */
const COLUMNS = 12

export default async function LogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  /*
   * The archive is the one screen a scoped outside role shares with the office.
   *
   * So it is reached with canSearchArchive rather than canWork, and what it contains is
   * then cut to that person's entities — the two questions kept apart, because "may you
   * open this" and "whose documents are on it" have different answers here.
   */
  const session = await requireSession()
  if (!canSearchArchive(session.role)) redirect(homeOf(session))
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(await searchParams)) {
    if (typeof v === 'string') sp.set(k, v)
    else if (Array.isArray(v)) v.forEach((x) => sp.append(k, x))
  }

  const filters = parseFilters(sp)
  // A MEMBER works their own queue rather than browsing the group's mail. Applied
  // after parsing so no query string can widen it.
  const wholeLog = canSeeWholeLog(session.role)
  const scope = await visibleEntityIds(session)

  if (scope !== null) {
    // A scoped role sees its companies' documents, all of them — not only what is
    // routed to it. An approver has to be able to find last March's invoice.
    filters.restrictToEntityIds = scope
  } else if (!wholeLog) {
    filters.restrictToUserId = session.userId
  }
  const showingDeleted = filters.showDeleted === true

  /**
   * Which level of the drill-down to render.
   *
   * A search, or the removed-documents view, goes straight to the list: looking for a
   * filename makes no sense confined to one company, and a handful of removed rows is
   * not worth navigating into.
   */
  /*
   * A filter that is not part of the hierarchy goes straight to the list.
   *
   * Browsing by company then type is the right way in when you do not know what you are
   * looking for. "Everything from this vendor" and "everything over $2,000" are the
   * opposite — you already know, and being shown five company cards with counts on them
   * is an extra click between you and the answer.
   */
  const searching =
    Boolean(filters.q?.trim()) ||
    Boolean(filters.vendorIds?.length) ||
    Boolean(filters.categoryIds?.length) ||
    // Approval and payment are the same kind of question: somebody already knows what
    // they are after — "what did we refuse" — and showing them company cards first puts
    // a click between them and the answer. These two also carry the links that replaced
    // the Paid, Refused and Done tabs, and a tab landed on a list.
    Boolean(filters.approvals?.length) ||
    filters.payment !== undefined ||
    filters.amountMin !== undefined ||
    filters.amountMax !== undefined
  const entitySel = filters.entityIsNull ? 'none' : (filters.entityIds?.[0] ?? null)
  const typeSel = filters.typeIsNull ? 'none' : (filters.documentTypeIds?.[0] ?? null)

  const level: 1 | 2 | 3 =
    searching || showingDeleted ? 3 : entitySel && typeSel ? 3 : entitySel ? 2 : 1
  // Each level fetches only what it draws. The point of the drill-down is to stop
  // loading every document to show a screen that lists none of them.
  const byEntity = level === 1 ? await countByEntity(session.companyGroupId, filters) : null
  const byType =
    level === 2 ? await countByType(session.companyGroupId, entityIdFor(entitySel), filters) : null
  const listing = level === 3 ? await listDocuments(session.companyGroupId, filters) : null

  const [entities, types, vendors, categories, approverFor, payer] = await Promise.all([
    /*
     * Scoped, like the documents are.
     *
     * This list feeds the drill-down's options, the breadcrumbs and the name of the
     * separate-company tab — so leaving it unscoped told an approver that a company
     * exists which they can see nothing of, which is the one thing the segregated flag
     * is for. A name is a small leak and still a leak.
     */
    prisma.entity.findMany({
      where: {
        companyGroupId: session.companyGroupId,
        ...(scope === null ? {} : { id: { in: scope } }),
      },
      orderBy: { sortOrder: 'asc' },
      select: {
        id: true,
        code: true,
        legalName: true,
        displayName: true,
        sortOrder: true,
        isSegregated: true,
      },
    }),
    prisma.documentType.findMany({
      where: { companyGroupId: session.companyGroupId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, label: true, code: true },
    }),
    // Only the vendors this person has documents from — the whole supplier list would
    // say who the other companies deal with.
    prisma.vendor.findMany({
      where: {
        companyGroupId: session.companyGroupId,
        ...(scope === null
          ? {}
          : { documents: { some: { entityId: { in: scope }, deletedAt: null } } }),
      },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
    prisma.category.findMany({
      where: { companyGroupId: session.companyGroupId, isActive: true },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, name: true },
    }),
    /*
     * Who approves and who pays, so a row in the log can name them.
     *
     * Two small queries for the whole page, not one per row — and only the names, which
     * is all the sentence needs.
     */
    approverIndex(session.companyGroupId),
    settlerName(session.companyGroupId),
  ])

  /*
   * The same sentence the queues use, on the one screen that holds everything.
   *
   * This is the answer to "where is it?" — a question the app could not answer from
   * anywhere, because each queue only knew about its own contents and the log, which
   * knew about all of them, only said ACTION or ARCHIVE. Somebody looking for a bill
   * found the row and still had to guess whether it was with the approver, with the
   * accountant, already paid, or waiting on nobody at all.
   *
   * Written from `whoseTurn` rather than in words of its own, so the log cannot describe
   * a bill differently from the screen the bill is sitting on.
   */
  const turnOf = (d: {
    disposition: string | null
    approvalStatus: 'PENDING' | 'APPROVED' | 'DENIED' | 'NEEDS_REVIEW' | null
    status: string | null
    entityId: string | null
    assignedTo: { name: string | null; email: string } | null
    assignedToUserId: string | null
  }) =>
    whoseTurn({
      approvalStatus: d.approvalStatus,
      archived: d.disposition === 'ARCHIVE',
      settled: d.status === 'DONE',
      holder: d.assignedTo?.name?.trim() || d.assignedTo?.email || null,
      isYou: d.assignedToUserId === session.userId,
      settler: payer,
      approver: d.entityId ? approverFor(d.entityId) : null,
    })

  /*
   * Who may correct a category: whoever may triage. The question "what was this money
   * for" belongs to the same people who decide what the paper is, and gating it tighter
   * would leave a hundred wrong categories with nobody allowed to touch them.
   */
  const canEdit = canTriage(session.role)
  const categoryOptions = categories

  /*
   * The companies kept in their own view name the tab that holds them, rather than the
   * app printing one workspace's answer. None of them means no tab: a split with nothing
   * on one side is two tabs that both say "everything".
   */
  const separate = entities.filter((e) => e.isSegregated)
  const separateLabel =
    separate.length === 0
      ? null
      : separate.length === 1
        ? tabName(separate[0])
        : 'Separate'

  const crumbEntity = entities.find((e) => e.id === entitySel)
  const crumbType = types.find((t) => t.id === typeSel)

  /*
   * One step up the drill-down.
   *
   * A search or the removed view jumped straight to level 3 without passing through a
   * company, so their way out is the top rather than a level that was never visited.
   */
  const upOneLevel =
    level === 3 && entitySel && typeSel && !searching && !showingDeleted
      ? hrefFor(sp, { entity: entitySel })
      : hrefFor(sp, {})
  const upLabel =
    level === 3 && entitySel && typeSel && !searching && !showingDeleted
      ? `Back to ${crumbEntity ? crumbEntity.code : 'the company'}`
      : 'Back to all companies'

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {/*
          Three audiences, three true sentences. A scoped approver or accountant sees
          their companies' whole archive — not "what is routed to you", which is a
          member's view and would have them looking for an invoice that is right there.
        */}
        <h1 className="text-[26px] font-extrabold text-navy-900">
          {wholeLog ? 'Master log' : scope !== null ? 'Archive' : 'My documents'}
        </h1>
        <p className="text-[13px] text-muted">
          {wholeLog
            ? 'Every document that has passed through the system. Nothing is ever deleted.'
            : scope !== null
              ? 'Every document for the companies you have access to. Search it, open it, download it.'
              : 'Every document routed to you, open or resolved.'}
        </p>
      </header>

      <PageHelp topic="log" />

      {showingDeleted && (
        <div className="flex items-center gap-3 rounded-xl border border-line bg-gold-50 px-4 py-2.5 text-[13px] text-gold-800">
          <Trash2 className="size-4 flex-none" aria-hidden />
          <span>
            Showing documents removed from the log. Nothing here was destroyed — the
            record, the file and the full history are intact, and Restore puts one back.
          </span>
          <Link href="/log" className="ml-auto flex-none font-medium underline">
            Back to the log
          </Link>
        </div>
      )}

      <LogFilters
        entities={entities.map((e) => ({ id: e.id, label: e.code }))}
        types={types.map((t) => ({ id: t.id, label: t.label }))}
        vendors={vendors.map((v) => ({ id: v.id, label: v.name }))}
        categories={categories.map((c) => ({ id: c.id, label: c.name }))}
        total={listing?.total ?? byEntity?.total ?? byType?.total ?? 0}
        level={level}
        separateLabel={separateLabel}
      />

      {/*
        Where you are, and every step back.

        The button repeats what the first crumb already links to, on purpose: the crumbs
        are small text and read as a label rather than as something to press, so "how do
        I get out of this company" had no visible answer. One level up, not browser
        history — this is a hierarchy, and going up is not always going back.
      */}
      {level > 1 && (
        <nav className="flex flex-wrap items-center gap-2 text-[13px]">
          <BackLink href={upOneLevel} label={upLabel} />
          <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
          <Link href={hrefFor(sp, {})} className="font-medium text-navy-700 hover:underline">
            All companies
          </Link>
          <span className="text-subtle">/</span>
          {level === 2 ? (
            <span className="font-medium text-navy-900">
              {crumbEntity ? `${crumbEntity.code} · ${crumbEntity.legalName}` : 'No entity'}
            </span>
          ) : (
            <>
              {/* A search spans every company, so there is no entity step to show —
                  printing "No entity" there claimed the opposite of what was happening. */}
              {entitySel && (
                <>
                  <Link
                    href={hrefFor(sp, { entity: entitySel })}
                    className="font-medium text-navy-700 hover:underline"
                  >
                    {crumbEntity ? crumbEntity.code : 'No entity'}
                  </Link>
                  <span className="text-subtle">/</span>
                </>
              )}
              <span className="font-medium text-navy-900">
                {crumbType
                  ? crumbType.label
                  : showingDeleted
                    ? 'Removed'
                    : searching
                      ? 'Search results'
                      : 'Not typed yet'}
              </span>
            </>
          )}
        </nav>
      )}

      {/* ---- level 1: the companies ---------------------------------------- */}
      {level === 1 && byEntity && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {byEntity.entities.map((e) => (
            <Link
              key={e.id}
              href={hrefFor(sp, { entity: e.id })}
              className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgba(18,40,74,0.05)] transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
            >
              <EntityBadge code={e.code} index={e.sortOrder} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold text-navy-900">
                  {e.legalName}
                </span>
                <span className="text-[12.5px] text-muted">
                  {e.count} document{e.count === 1 ? '' : 's'}
                </span>
              </span>
              <ChevronRight className="size-4 flex-none text-subtle group-hover:text-navy-700" aria-hidden />
            </Link>
          ))}

          {byEntity.unassigned > 0 && (
            <Link
              href={hrefFor(sp, { entity: 'none' })}
              className="group flex items-center gap-3 rounded-xl border border-dashed border-line bg-surface px-4 py-3.5 transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
            >
              <span className="rounded-full bg-line-soft px-2 py-0.5 text-[11px] font-medium text-muted">
                None
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-navy-900">
                  Entity not identified
                </span>
                <span className="text-[12.5px] text-muted">
                  {byEntity.unassigned} document{byEntity.unassigned === 1 ? '' : 's'}
                </span>
              </span>
              <ChevronRight className="size-4 flex-none text-subtle group-hover:text-navy-700" aria-hidden />
            </Link>
          )}

          {/*
            "Nothing in the log yet" is wrong the moment one view is empty and the log
            is not — which is exactly what a separate-company tab looks like before its
            first document is filed. Saying which view is empty is the difference
            between "the import did not work" and "nothing here yet".
          */}
          {byEntity.entities.length === 0 && byEntity.unassigned === 0 && (
            <EmptyState
              label={
                filters.view === 'segregated'
                  ? `Nothing filed under ${separateLabel ?? 'this company'} yet. Everything else is under Main.`
                  : filters.view === 'main' && separateLabel
                    ? `Nothing here. ${separateLabel} keeps its documents in its own tab.`
                    : 'Nothing in the log yet'
              }
            />
          )}
        </div>
      )}

      {/* ---- level 2: the document types inside one company ---------------- */}
      {level === 2 && byType && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {byType.types.map((t) => {
            const Icon = documentTypeIcon(t.code)
            return (
              <Link
                key={t.id}
                href={hrefFor(sp, { entity: entitySel, type: t.id })}
                className="group flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3.5 shadow-[0_1px_2px_rgba(18,40,74,0.05)] transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
              >
                <span className="grid size-9 flex-none place-items-center rounded-[10px] bg-navy-50 text-navy-700">
                  <Icon className="size-4.5" strokeWidth={1.8} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] font-semibold text-navy-900">
                    {t.label}
                  </span>
                  <span className="text-[12.5px] text-muted">
                    {t.count} document{t.count === 1 ? '' : 's'}
                  </span>
                </span>
                <ChevronRight className="size-4 flex-none text-subtle group-hover:text-navy-700" aria-hidden />
              </Link>
            )
          })}

          {byType.untyped > 0 && (
            <Link
              href={hrefFor(sp, { entity: entitySel, type: 'none' })}
              className="group flex items-center gap-3 rounded-xl border border-dashed border-line bg-surface px-4 py-3.5 transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
            >
              <span className="grid size-9 flex-none place-items-center rounded-[10px] bg-line-soft text-muted">
                <FileQuestion className="size-4.5" strokeWidth={1.8} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-semibold text-navy-900">Not typed yet</span>
                <span className="text-[12.5px] text-muted">
                  {byType.untyped} document{byType.untyped === 1 ? '' : 's'}
                </span>
              </span>
              <ChevronRight className="size-4 flex-none text-subtle group-hover:text-navy-700" aria-hidden />
            </Link>
          )}

          {byType.types.length === 0 && byType.untyped === 0 && (
            <EmptyState label="Nothing filed under this company" />
          )}
        </div>
      )}

      {/* ---- level 3: the documents themselves ----------------------------- */}
      {level === 3 && listing && (
        <>
          <div className="overflow-x-auto rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(18,40,74,0.05)]">
            <table className="w-full min-w-[1100px] text-sm">
              <thead className="border-b border-line bg-navy-50/60 text-left text-[10.5px] uppercase tracking-[0.07em] text-navy-700">
                <tr>
                  <th className="px-4 py-3 font-bold">Entity</th>
                  <th className="px-4 py-3 font-bold">Date</th>
                  <th className="px-4 py-3 font-bold">Document</th>
                  <th className="px-4 py-3 font-bold">Type</th>
                  <th className="px-4 py-3 font-bold">Vendor</th>
                  <th className="px-4 py-3 font-bold">Category</th>
                  <th className="px-4 py-3 text-right font-bold">Amount</th>
                  <th className="px-4 py-3 font-bold">Due</th>
                  <th className="px-4 py-3 font-bold">Decision</th>
                  <th className="px-4 py-3 font-bold">Status</th>
                  <th className="px-4 py-3" />
                  <th className="px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {listing.rows.map((d) => (
                  <PeekRow
                    key={d.id}
                    id={d.id}
                    title={d.finalFilename ?? d.originalFilename}
                    hasFile={Boolean(d.storageKey)}
                    colSpan={COLUMNS}
                  >
                    <td className="whitespace-nowrap px-4 py-3">
                      <EntityBadge code={d.entity?.code} index={d.entity?.sortOrder ?? 0} />
                      {d.entity?.isSegregated && (
                        <span className="ml-1.5 text-[10px] text-subtle">separate</span>
                      )}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-[12.5px] text-muted">
                      {formatDate(d.documentDate)}
                    </td>
                    <td className="max-w-[320px] px-4 py-3">
                      {/* The chevron at the end of the row opens it; a link out of the
                          log to a form was never what someone scanning wanted. */}
                      <span
                        className="block truncate font-mono text-[12px] font-medium text-navy-700"
                        title={d.finalFilename ?? d.originalFilename}
                      >
                        {d.finalFilename ?? d.originalFilename}
                      </span>
                      {d.summaryNote && (
                        <span className="mt-0.5 block truncate text-[12px] text-subtle">
                          {d.summaryNote}
                        </span>
                      )}
                      {/*
                        Whose turn it is, under the filename — the thing somebody
                        searching the log actually came to find out. A filename tells
                        you the document exists; this tells you where it stopped.
                      */}
                      {(() => {
                        const turn = turnOf(d)
                        return (
                          <span
                            className={`mt-1 inline-block w-fit rounded-full px-2 py-0.5 text-[11px] font-bold ${TURN_TONE[turn.tone]}`}
                          >
                            {turn.label}
                          </span>
                        )
                      })()}
                      {/* The same file arriving twice is a normal accident during an
                          import. Saying so here is what stops it being decided twice. */}
                      {d.linksFrom[0] && (
                        <Link
                          href={`/log?q=${encodeURIComponent(d.finalFilename ?? d.originalFilename)}`}
                          className="mt-1 inline-flex items-center gap-1 rounded bg-clay-100 px-1.5 py-0.5 text-[11px] font-semibold text-clay-700 hover:underline"
                          title="An identical file is already in the log."
                        >
                          <Copy className="size-3" aria-hidden />
                          Duplicate
                        </Link>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-[12.5px] text-muted">
                      {d.documentType ? (
                        <span className="inline-flex items-center gap-1.5">
                          {(() => {
                            const Icon = documentTypeIcon(d.documentType.code)
                            return (
                              <Icon
                                className={`size-3.5 ${documentTypeInk(d.documentType.code)}`}
                                strokeWidth={2}
                                aria-hidden
                              />
                            )
                          })()}
                          {d.documentType.label}
                        </span>
                      ) : (
                        <span className="text-subtle">—</span>
                      )}
                    </td>
                    <td className="max-w-[180px] truncate px-4 py-3 text-[12.5px] text-muted">
                      {d.vendor?.name ?? d.payeeName ?? <span className="text-subtle">—</span>}
                    </td>
                    {/* Editable in place. Filter the log to a category, see what does not
                        belong, fix it in the row — which is the only shape in which
                        correcting a hundred of them is work anybody will actually do. */}
                    <td className="whitespace-nowrap px-4 py-3">
                      {canEdit ? (
                        <CategoryCell
                          documentId={d.id}
                          categoryId={d.category?.id ?? null}
                          categories={categoryOptions}
                        />
                      ) : (
                        <span className="text-[12.5px] text-muted">
                          {d.category?.name ?? <span className="text-subtle">—</span>}
                        </span>
                      )}
                    </td>
                    <td className="tabular whitespace-nowrap px-4 py-3 text-right text-[13.5px] font-bold text-navy-900">
                      {formatMoney(d.amount)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <DueBadge date={d.dueDate} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <DispositionBadge value={d.disposition} />
                      {d.dispositionReason && (
                        <span className="ml-1.5 text-[10px] text-subtle">
                          {d.dispositionReason.toLowerCase().replace(/_/g, ' ')}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <StatusBadge value={d.status} />
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right">
                      {showingDeleted ? (
                        <form action={restoreDocument.bind(null, d.id)}>
                          <button className={BTN.quiet}>
                            <Undo2 className="size-3.5" aria-hidden />
                            Restore
                          </button>
                        </form>
                      ) : (
                        <form action={deleteDocument.bind(null, d.id)}>
                          <button
                            className={BTN.danger}
                            title="Remove from the log. The record and its history are kept, and this can be undone."
                            aria-label={`Remove ${d.finalFilename ?? d.originalFilename} from the log`}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </button>
                        </form>
                      )}
                    </td>
                  </PeekRow>
                ))}

                {listing.rows.length === 0 && (
                  <tr>
                    <td colSpan={COLUMNS} className="px-4 py-16 text-center">
                      <span className="mx-auto mb-3 grid size-12 place-items-center rounded-full bg-navy-50 text-navy-500">
                        <Search className="size-5" strokeWidth={1.6} aria-hidden />
                      </span>
                      <span className="block text-[15px] font-bold text-navy-900">
                        No documents match
                      </span>
                      <span className="mt-1 block text-[13px] text-muted">
                        Clear a filter, or{' '}
                        <Link href="/upload" className="text-navy-700 underline">
                          upload a batch
                        </Link>
                        .
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {listing.pageCount > 1 && (
            <div className="flex items-center justify-between text-[12.5px] text-muted">
              <span>
                Page {listing.page} of {listing.pageCount}
              </span>
              <div className="flex gap-2">
                {listing.page > 1 && <PageLink sp={sp} page={listing.page - 1} label="Previous" />}
                {listing.page < listing.pageCount && (
                  <PageLink sp={sp} page={listing.page + 1} label="Next" />
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * A company's name at tab length. The legal suffix is noise in a two-word tab, and
 * "CoLAB Ops Perfection LLC" pushes the other tabs off a narrow screen.
 */
function tabName(entity: { displayName: string | null; legalName: string }) {
  return (entity.displayName ?? entity.legalName).replace(/,?\s+(LLC|Inc\.?|L\.L\.C\.)$/i, '')
}

function EmptyState({ label }: { label: string }) {
  return (
    <p className="col-span-full rounded-xl border border-dashed border-line px-4 py-12 text-center text-[13px] text-muted">
      {label}
    </p>
  )
}

/**
 * A link that keeps the things that apply at every level — the search box, the
 * Main/Ops Perfection split, the decision and status filters — while replacing the two
 * that say where you are.
 */
function hrefFor(sp: URLSearchParams, at: { entity?: string | null; type?: string | null }) {
  const next = new URLSearchParams(sp)
  next.delete('entity')
  next.delete('type')
  next.delete('page')
  if (at.entity) next.set('entity', at.entity)
  if (at.type) next.set('type', at.type)
  const q = next.toString()
  return q ? `/log?${q}` : '/log'
}


function PageLink({ sp, page, label }: { sp: URLSearchParams; page: number; label: string }) {
  const next = new URLSearchParams(sp)
  next.set('page', String(page))
  return (
    <Link
      href={`/log?${next.toString()}`}
      className="rounded-lg border border-line bg-surface px-2.5 py-1.5 font-semibold text-navy-700 transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
    >
      {label}
    </Link>
  )
}

/** `none` in the URL means "the ones with no entity", which as a filter is null. */
function entityIdFor(selection: string | null) {
  return selection === 'none' ? null : selection
}
