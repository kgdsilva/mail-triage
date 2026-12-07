import { Prisma } from '@/generated/prisma/client'
import type {
  ActionKind,
  ApprovalStatus,
  Disposition,
  DispositionReason,
  DocStatus,
} from '@/generated/prisma/enums'
import { prisma } from '@/server/db/client'

export type LogFilters = {
  q?: string
  entityIds?: string[]
  documentTypeIds?: string[]
  statuses?: DocStatus[]
  dispositions?: Disposition[]
  dateFrom?: Date
  dateTo?: Date
  /** Segregated entities (OP) sit in their own view rather than the group-wide list. */
  view?: 'main' | 'segregated' | 'all'
  /**
   * Limits the result to documents assigned to this user. Set for roles that do not
   * browse the group-wide log (MEMBER) — see canSeeWholeLog in server/session.ts.
   * This is a permission boundary, so it is applied last and cannot be overridden by
   * anything the caller puts in the query string.
   */
  restrictToUserId?: string
  /** Vendor and spend category, for finding every invoice from one supplier. */
  vendorIds?: string[]
  categoryIds?: string[]
  /** Inclusive money range, in dollars. Either end may be omitted. */
  amountMin?: number
  amountMax?: number
  /**
   * Where a bill stands with its approver.
   *
   * `none` is the documents that never carried a status at all — a cheque, a notice,
   * anything nobody had to clear. Carrying a status is what makes a document a bill;
   * see approvalFor in this file.
   */
  approvals?: (ApprovalStatus | 'none')[]
  /**
   * Whether money has actually left against the document.
   *
   * `unpaid` means a bill with nothing paid against it, not every document without a
   * payment — otherwise picking it would return the whole archive, cheques and notices
   * included, and answer nobody's question.
   */
  payment?: 'paid' | 'unpaid'
  /**
   * A hard boundary, not a filter: the entities this person may see at all.
   *
   * Applied last and intersected with whatever `entityIds` the query string asked for,
   * so a scoped role cannot widen its own view by editing the URL. Undefined means no
   * restriction, which is the administrators.
   */
  restrictToEntityIds?: string[]
  /** Shows the removed rows instead of hiding them, so a removal can be undone. */
  showDeleted?: boolean
  /**
   * Drilling into the documents whose entity or type was never established. The log
   * navigates by entity and then type, so without a way to select "none" those
   * documents would have no route to them at all.
   */
  entityIsNull?: boolean
  typeIsNull?: boolean
  page?: number
  pageSize?: number
}

export const DEFAULT_PAGE_SIZE = 50

/**
 * Resolves the free-text box against the generated `search_vector` (filenames and human
 * notes) plus a trigram match on vendor name, which the vector cannot cover because the
 * vendor lives on another table.
 *
 * Returns null when there is no query, meaning "do not constrain by id".
 */
async function searchIds(companyGroupId: string, q: string): Promise<string[]> {
  const like = `%${q}%`
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT d.id
    FROM "document" d
    LEFT JOIN "vendor" v ON v.id = d.vendor_id
    WHERE d.company_group_id = ${companyGroupId}
      AND (
        d.search_vector @@ websearch_to_tsquery('english', ${q})
        OR v.name ILIKE ${like}
        OR d.original_filename ILIKE ${like}
        OR d.final_filename ILIKE ${like}
        -- The number a vendor quotes on the phone. Matched as a substring because
        -- people type "4471" for "INV-004471", and exact-match would find nothing.
        OR d.invoice_number ILIKE ${like}
      )
    LIMIT 5000
  `
  return rows.map((r) => r.id)
}

export async function buildWhere(
  companyGroupId: string,
  filters: LogFilters,
): Promise<Prisma.DocumentWhereInput> {
  const where: Prisma.DocumentWhereInput = {
    companyGroupId,
    // Soft delete only — the master log never loses a row, it just stops showing it.
    deletedAt: filters.showDeleted ? { not: null } : null,
  }

  if (filters.q?.trim()) {
    where.id = { in: await searchIds(companyGroupId, filters.q.trim()) }
  }
  if (filters.entityIsNull) where.entityId = null
  else if (filters.entityIds?.length) where.entityId = { in: filters.entityIds }

  if (filters.typeIsNull) where.documentTypeId = null
  else if (filters.documentTypeIds?.length) where.documentTypeId = { in: filters.documentTypeIds }
  if (filters.vendorIds?.length) where.vendorId = { in: filters.vendorIds }
  if (filters.categoryIds?.length) where.categoryId = { in: filters.categoryIds }

  if (filters.amountMin !== undefined || filters.amountMax !== undefined) {
    where.amount = {
      ...(filters.amountMin !== undefined ? { gte: filters.amountMin } : {}),
      ...(filters.amountMax !== undefined ? { lte: filters.amountMax } : {}),
    }
  }

  if (filters.statuses?.length) where.status = { in: filters.statuses }
  if (filters.dispositions?.length) where.disposition = { in: filters.dispositions }

  /*
   * Approval and payment, the two questions the log could not answer.
   *
   * "What did we pay last quarter" and "what did the approver refuse" both used to live
   * only in a tab on somebody else's screen, which meant that leaving that screen lost
   * them. They are properties of the document, so they belong here.
   */
  if (filters.approvals?.length) {
    const named = filters.approvals.filter((a): a is ApprovalStatus => a !== 'none')
    const wantsNone = filters.approvals.includes('none')
    const clauses: Prisma.DocumentWhereInput[] = []
    if (named.length) clauses.push({ approvalStatus: { in: named } })
    if (wantsNone) clauses.push({ approvalStatus: null })
    // One clause can go straight on the where; two have to be an OR, since a document
    // cannot be both null and APPROVED.
    if (clauses.length === 1) Object.assign(where, clauses[0])
    else where.OR = clauses
  }

  if (filters.payment === 'paid') where.payments = { some: {} }
  if (filters.payment === 'unpaid') {
    where.payments = { none: {} }
    // AND rather than `where.approvalStatus`, which the approval filter above may
    // already have set. Assigning would silently throw that choice away; an AND lets
    // the two narrow each other, and an impossible pair honestly returns nothing.
    where.AND = [{ approvalStatus: { not: null } }]
  }

  if (filters.dateFrom || filters.dateTo) {
    where.documentDate = {
      ...(filters.dateFrom ? { gte: filters.dateFrom } : {}),
      ...(filters.dateTo ? { lte: filters.dateTo } : {}),
    }
  }

  // The segregated view is a display split, never a permission: `all` is always
  // available and no role is prevented from seeing OP.
  if (filters.view === 'main') where.entity = { isSegregated: false }
  if (filters.view === 'segregated') where.entity = { isSegregated: true }

  // Applied last: a restricted viewer never sees beyond their own assignments.
  if (filters.restrictToUserId) where.assignedToUserId = filters.restrictToUserId

  /*
   * And last of all, the entity boundary.
   *
   * Intersected with whatever the query string asked for rather than replacing it, so a
   * scoped role that selects a company it cannot see gets nothing instead of everything.
   * This has to come after `entityIsNull` too: a document with no entity belongs to no
   * company, so it is nobody's but an administrator's.
   */
  if (filters.restrictToEntityIds) {
    const asked = filters.entityIds?.length ? filters.entityIds : null
    const allowed = asked
      ? filters.restrictToEntityIds.filter((id) => asked.includes(id))
      : filters.restrictToEntityIds
    where.entityId = { in: allowed }
  }

  return where
}

export const LOG_INCLUDE = {
  // sortOrder drives the entity's badge colour; code drives the type icon.
  entity: { select: { code: true, legalName: true, isSegregated: true, sortOrder: true } },
  linksFrom: { where: { relation: 'DUPLICATE_OF' }, select: { toDocumentId: true }, take: 1 },
  batch: { select: { label: true } },
  documentType: { select: { label: true, code: true } },
  vendor: { select: { name: true } },
  // Shown in the log and editable there: for a backlog of a hundred wrong categories,
  // opening each document to fix one field is the difference between a job somebody
  // does and a job nobody does.
  category: { select: { id: true, name: true } },
  storageFolder: { select: { pathCache: true } },
  assignedTo: { select: { name: true, email: true } },
} satisfies Prisma.DocumentInclude

export async function listDocuments(companyGroupId: string, filters: LogFilters) {
  const where = await buildWhere(companyGroupId, filters)
  const page = Math.max(1, filters.page ?? 1)
  const pageSize = Math.min(500, filters.pageSize ?? DEFAULT_PAGE_SIZE)

  const [rows, total] = await Promise.all([
    prisma.document.findMany({
      where,
      include: LOG_INCLUDE,
      // Undated documents are usually the freshly uploaded ones; keep them visible.
      orderBy: [{ documentDate: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.document.count({ where }),
  ])

  return { rows, total, page, pageSize, pageCount: Math.max(1, Math.ceil(total / pageSize)) }
}

/** Every row of the filtered set, unpaginated, for CSV export. */
export async function listAllForExport(companyGroupId: string, filters: LogFilters) {
  const where = await buildWhere(companyGroupId, filters)
  return prisma.document.findMany({
    where,
    include: LOG_INCLUDE,
    orderBy: [{ documentDate: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }],
    take: 20000,
  })
}

/**
 * `restrictToUserId` guards direct URL access: without it a member could open any
 * document by guessing an id, which the filtered log would never have shown them.
 */
export function getDocument(companyGroupId: string, id: string, restrictToUserId?: string) {
  return prisma.document.findFirst({
    where: {
      id,
      companyGroupId,
      deletedAt: null,
      ...(restrictToUserId ? { assignedToUserId: restrictToUserId } : {}),
    },
    include: {
      ...LOG_INCLUDE,
      batch: { select: { id: true, label: true } },
      events: {
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { name: true, email: true } } },
      },
    },
  })
}

/** The next document still awaiting a decision — drives auto-advance on the classify screen. */
export async function nextUnreviewed(companyGroupId: string, afterId?: string) {
  return prisma.document.findFirst({
    where: {
      companyGroupId,
      deletedAt: null,
      disposition: 'UNREVIEWED',
      ...(afterId ? { id: { not: afterId } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    select: { id: true },
  })
}

/**
 * What is actually waiting on a person, in one place.
 *
 * The nav badge and the Review screen's own tabs both read from here. They used to
 * count separately and could disagree — a badge saying five over a screen saying none
 * is worse than either number alone, because it leaves nowhere to go and nothing to
 * click.
 */
export const NEEDS_LOOK_WHERE = (companyGroupId: string) => ({
  companyGroupId,
  deletedAt: null,
  disposition: 'UNREVIEWED' as const,
})

/**
 * Decided, but with no name or no home — so not actually filed.
 *
 * A quick decision on the review table answers "what is this" without filing it, and
 * until now an automatic decision left the folder empty too. These are finished
 * decisions with unfinished filing, and they have to be findable or they are simply
 * lost.
 */
export const NOT_FILED_WHERE = (companyGroupId: string) => ({
  companyGroupId,
  deletedAt: null,
  disposition: { not: 'UNREVIEWED' as const },
  OR: [{ finalFilename: null }, { storageFolderId: null }],
})

export async function countUnreviewed(companyGroupId: string) {
  return prisma.document.count({ where: NEEDS_LOOK_WHERE(companyGroupId) })
}

export async function countNotFiled(companyGroupId: string) {
  return prisma.document.count({ where: NOT_FILED_WHERE(companyGroupId) })
}

export type EventInput = {
  documentId: string
  actorUserId: string | null
  action: string
  fromValue?: Prisma.InputJsonValue
  toValue?: Prisma.InputJsonValue
}

/**
 * Appends to the audit trail. Takes an optional transaction client so an event and the
 * change it describes commit together — a recorded change with no event, or an event
 * with no change, would both undermine the log.
 */
export function recordEvent(event: EventInput, tx: Prisma.TransactionClient = prisma) {
  return tx.documentEvent.create({ data: event })
}

export type ClassifyInput = {
  entityId: string | null
  documentTypeId: string | null
  vendorId: string | null
  documentDate: Date | null
  dueDate: Date | null
  amount: number | null
  disposition: Disposition
  dispositionReason: DispositionReason | null
  status: DocStatus
  storageFolderId: string | null
  finalFilename: string | null
  summaryNote: string | null
  internalNotes: string | null
  assignedToUserId: string | null
  /** Null unless disposition is ACTION — the database enforces that pairing. */
  actionKind: ActionKind | null
}

/**
 * The rules a decision must satisfy, wherever it was made — the full classify form or a
 * one-click decision on the review table. Checked here as well as by the database CHECK
 * constraints: the constraints are the guarantee, this is so a person gets a sentence
 * instead of a Postgres error.
 */
function assertDecisionCoherent(input: {
  disposition: Disposition
  dispositionReason: DispositionReason | null
  actionKind: ActionKind | null
}) {
  if (input.disposition === 'UNREVIEWED') {
    throw new Error('Choose Archive or Send for action — a document cannot be filed undecided.')
  }
  if (input.disposition === 'ARCHIVE' && !input.dispositionReason) {
    throw new Error('Archiving requires a reason — it is what makes the decision auditable.')
  }
  if (input.disposition === 'ACTION' && !input.actionKind) {
    throw new Error('An action item needs to say what it is asking for: pay, confirm or review.')
  }
}

/**
 * What the approval chain should say after a decision.
 *
 * A bill becoming payable is what puts it in front of its approver, so PENDING is set
 * here — on the one path every decision in the app already goes through — rather than
 * by each screen remembering to. Deciding "this needs paying" a second time, after a
 * denial, restarts the approval: the refusal stays in the history, which is where the
 * reason for it belongs, and nobody has to pay a bill the system still calls denied.
 *
 * Anything that is not a payable bill has no approval status at all. A cheque received
 * and an archived statement are not waiting on anyone, and giving them a status would
 * put them on a screen whose question does not apply to them.
 */
function approvalFor(actionKind: ActionKind | null) {
  return actionKind === 'PAY' ? ('PENDING' as const) : null
}

/**
 * Commits a classification and records what changed, in one transaction.
 *
 * The archive-needs-a-reason rule is checked here as well as by the database CHECK
 * constraint. The constraint is the guarantee; this is so the operator gets a sentence
 * instead of a Postgres error.
 */
/**
 * What the model had suggested, flattened to the fields a person can disagree with.
 *
 * Recorded on every classification so a correction is self-describing: the event says
 * what was proposed and what was decided, side by side, instead of only what the row
 * used to hold. `aiSuggestion` alone cannot answer this later — it lives on the document
 * and a re-read overwrites it, so without this the evidence of a disagreement is gone
 * the next time the reader runs. Monthly divergence reports are built from these.
 */
function suggestedBy(aiSuggestion: unknown) {
  if (!aiSuggestion || typeof aiSuggestion !== 'object') return null
  const s = aiSuggestion as Record<string, unknown>
  return {
    disposition: s.disposition ?? null,
    dispositionReason: s.dispositionReason ?? null,
    actionKind: s.actionKind ?? null,
    entityId: s.entityId ?? null,
    documentTypeId: s.documentTypeId ?? null,
    confidence: s.confidence ?? null,
    decisionConfidence: s.decisionConfidence ?? null,
    readAt: s.readAt ?? null,
  }
}

export async function classifyDocument(
  companyGroupId: string,
  documentId: string,
  actorUserId: string,
  input: ClassifyInput,
) {
  assertDecisionCoherent(input)

  const before = await prisma.document.findFirst({
    where: { id: documentId, companyGroupId, deletedAt: null },
  })
  if (!before) throw new Error('Document not found')

  return prisma.$transaction(async (tx) => {
    const updated = await tx.document.update({
      where: { id: documentId },
      data: {
        ...input,
        amount: input.amount == null ? null : new Prisma.Decimal(input.amount),
        approvalStatus: approvalFor(input.actionKind),
        // A restarted approval starts clean: the previous note described a decision that
        // has been superseded, and leaving it on the row would read as current.
        ...(approvalFor(input.actionKind) === null || before.actionKind !== 'PAY'
          ? { approvalNote: null, approvalDecidedByUserId: null, approvalDecidedAt: null }
          : {}),
        reviewedByUserId: actorUserId,
        reviewedAt: new Date(),
        filedAt: input.storageFolderId ? new Date() : null,
      },
    })

    await recordEvent(
      {
        documentId,
        actorUserId,
        action: before.disposition === 'UNREVIEWED' ? 'classified' : 'reclassified',
        fromValue: {
          disposition: before.disposition,
          dispositionReason: before.dispositionReason,
          status: before.status,
          entityId: before.entityId,
          suggested: suggestedBy(before.aiSuggestion),
        },
        toValue: {
          disposition: updated.disposition,
          dispositionReason: updated.dispositionReason,
          status: updated.status,
          entityId: updated.entityId,
        },
      },
      tx,
    )

    return updated
  })
}

/**
 * The three one-click decisions on the review table.
 *
 * A quick decision answers "what is this?" and nothing else. It deliberately does not
 * set a vendor, amount, folder or final filename — that is the classify form's job — so
 * a document decided here is decided but NOT yet filed. The review table shows that
 * difference rather than implying the work is finished.
 */
export type QuickDecision = 'TO_ACCOUNTING' | 'PAY' | 'ARCHIVE' | 'SPAM'

const QUICK_DECISIONS: Record<
  QuickDecision,
  { disposition: Disposition; dispositionReason: DispositionReason | null; actionKind: ActionKind | null; status: DocStatus }
> = {
  /*
   * Sent to accounting, which is a different sentence from "this must be paid".
   *
   * The person reviewing the post can tell that a letter is about money. They often
   * cannot tell whether anything is actually owed on it — a statement, a notice, a
   * renewal and an invoice look much the same at a glance, and the one who knows is
   * the accountant. Asking the reviewer to answer it anyway is how a statement reaches
   * an approver as a bill.
   *
   * REVIEW rather than PAY, so `approvalFor` leaves the approval chain empty and it
   * lands on the accountant's own "Is it a bill?" queue instead of in the approver's.
   * MANUAL_INVOICE records that a person put it in the money flow by hand, which is
   * also what distinguishes it from anything else carrying REVIEW.
   */
  TO_ACCOUNTING: {
    disposition: 'ACTION',
    dispositionReason: 'MANUAL_INVOICE',
    actionKind: 'REVIEW',
    status: 'WAITING',
  },
  // Needs paying: it enters someone's queue, unassigned until routed.
  PAY: {
    disposition: 'ACTION',
    dispositionReason: 'MANUAL_INVOICE',
    actionKind: 'PAY',
    status: 'WAITING',
  },
  // "No payment needed" is the brief's FYI bucket: seen, nothing to do. Not OTHER,
  // which would make every archived document's reason say nothing in six months.
  ARCHIVE: {
    disposition: 'ARCHIVE',
    dispositionReason: 'FYI_STATEMENT',
    actionKind: null,
    status: 'ARCHIVED',
  },
  SPAM: {
    disposition: 'ARCHIVE',
    dispositionReason: 'SPAM_SOLICITATION',
    actionKind: null,
    status: 'ARCHIVED',
  },
}

/** The archive reasons a person may choose from, which is all of them but AUTOPAY. */
export type ArchiveReason =
  | 'SPAM_SOLICITATION'
  | 'FYI_STATEMENT'
  | 'INCOMING_CHECK'
  | 'NOT_COMPANY_MAIL'
  | 'OTHER'

/**
 * Files a document with a stated reason, recorded as the decision it is.
 *
 * `quickDecide` carries a fixed reason per button, which is right for a two-button
 * triage row but not for the accountant, who is answering "why is this not a bill" and
 * whose answer is the part an auditor reads back a year later. Same writes, same event,
 * same coherence check — only the reason comes from the caller.
 */
export async function archiveWithReason(
  companyGroupId: string,
  documentId: string,
  actorUserId: string,
  reason: ArchiveReason,
) {
  const target = {
    disposition: 'ARCHIVE' as const,
    dispositionReason: reason as DispositionReason,
    actionKind: null,
    status: 'ARCHIVED' as const,
  }
  assertDecisionCoherent(target)

  const before = await prisma.document.findFirst({
    where: { id: documentId, companyGroupId, deletedAt: null },
    select: {
      disposition: true,
      dispositionReason: true,
      actionKind: true,
      status: true,
      aiSuggestion: true,
    },
  })
  if (!before) throw new Error('Document not found')

  return prisma.$transaction(async (tx) => {
    const updated = await tx.document.update({
      where: { id: documentId },
      data: {
        ...target,
        // An archived document is in nobody's queue, so it keeps no assignee.
        assignedToUserId: null,
        reviewedByUserId: actorUserId,
        reviewedAt: new Date(),
      },
    })

    await recordEvent(
      {
        documentId,
        actorUserId,
        action: before.disposition === 'UNREVIEWED' ? 'classified' : 'reclassified',
        fromValue: {
          disposition: before.disposition,
          dispositionReason: before.dispositionReason,
          actionKind: before.actionKind,
          status: before.status,
          suggested: suggestedBy(before.aiSuggestion),
        },
        toValue: { ...target, via: 'accounting-not-a-bill' },
      },
      tx,
    )

    return updated
  })
}

export async function quickDecide(
  companyGroupId: string,
  documentId: string,
  actorUserId: string,
  decision: QuickDecision,
) {
  const target = QUICK_DECISIONS[decision]
  if (!target) throw new Error('Unknown decision')
  assertDecisionCoherent(target)

  const before = await prisma.document.findFirst({
    where: { id: documentId, companyGroupId, deletedAt: null },
    select: {
      disposition: true,
      dispositionReason: true,
      actionKind: true,
      status: true,
      documentTypeId: true,
      aiSuggestion: true,
    },
  })
  if (!before) throw new Error('Document not found')

  // Calling something spam is also a statement about what type it is. Only fill the
  // type when it is still empty — never overwrite a type a person already chose.
  let documentTypeId: string | undefined
  if (decision === 'SPAM' && !before.documentTypeId) {
    const spamType = await prisma.documentType.findFirst({
      where: { companyGroupId, code: 'SPAM', isActive: true },
      select: { id: true },
    })
    documentTypeId = spamType?.id
  }

  return prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id: documentId },
      data: {
        ...target,
        approvalStatus: approvalFor(target.actionKind),
        ...(approvalFor(target.actionKind) === null
          ? { approvalNote: null, approvalDecidedByUserId: null, approvalDecidedAt: null }
          : {}),
        ...(documentTypeId ? { documentTypeId } : {}),
        // An archived document never enters a queue, so it does not keep an assignee
        // either — one left behind would sit in somebody's name asking nothing of them.
        ...(target.disposition === 'ARCHIVE' ? { assignedToUserId: null } : {}),
        reviewedByUserId: actorUserId,
        reviewedAt: new Date(),
      },
    })

    await recordEvent(
      {
        documentId,
        actorUserId,
        action: before.disposition === 'UNREVIEWED' ? 'classified' : 'reclassified',
        fromValue: {
          disposition: before.disposition,
          dispositionReason: before.dispositionReason,
          actionKind: before.actionKind,
          status: before.status,
          suggested: suggestedBy(before.aiSuggestion),
        },
        toValue: { ...target, via: 'quick-review' },
      },
      tx,
    )
  })
}

/**
 * Sharpens why something was archived, from the review table, without reopening the
 * full form. The default reason a quick archive applies is a reasonable guess; this is
 * how it becomes accurate.
 */
export async function setArchiveReason(
  companyGroupId: string,
  documentId: string,
  actorUserId: string,
  reason: DispositionReason,
) {
  const before = await prisma.document.findFirst({
    where: { id: documentId, companyGroupId, deletedAt: null, disposition: 'ARCHIVE' },
    select: { dispositionReason: true },
  })
  if (!before) throw new Error('Document not found, or not archived')

  return prisma.$transaction(async (tx) => {
    await tx.document.update({
      where: { id: documentId },
      data: { dispositionReason: reason },
    })
    await recordEvent(
      {
        documentId,
        actorUserId,
        action: 'reclassified',
        fromValue: { dispositionReason: before.dispositionReason },
        toValue: { dispositionReason: reason },
      },
      tx,
    )
  })
}

/** Rows for the review sweep: everything still undecided, plus decided ones on request. */
export function listForReview(
  companyGroupId: string,
  opts: { includeDecided: boolean; notFiledOnly?: boolean; entityId?: string | null },
) {
  const base = opts.notFiledOnly
    ? NOT_FILED_WHERE(companyGroupId)
    : opts.includeDecided
      ? { companyGroupId, deletedAt: null }
      : NEEDS_LOOK_WHERE(companyGroupId)

  return prisma.document.findMany({
    where: {
      ...base,
      ...(opts.entityId ? { entityId: opts.entityId } : {}),
    },
    include: {
      entity: { select: { id: true, code: true, legalName: true, sortOrder: true } },
      documentType: { select: { label: true, code: true } },
      vendor: { select: { name: true } },
      batch: { select: { label: true } },
      // Enough to say "this is a duplicate" and link to the original. Uploading the
      // same folder twice is a normal accident during an import, and a duplicate that
      // only shows up on the classify screen is a decision made twice.
      linksFrom: {
        where: { relation: 'DUPLICATE_OF' },
        select: { toDocumentId: true },
        take: 1,
      },
    },
    orderBy: [
      { disposition: 'asc' },
      { entity: { sortOrder: 'asc' } },
      { documentDate: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'asc' },
    ],
    take: 500,
  })
}

/** Incoming third-party checks, for reconciliation. Archived, so never in a queue. */
/**
 * Which documents are cheques, as one predicate both the list and its count read.
 *
 * The count used to be the length of the list, and the list was only fetched when its
 * own tab was open — so the tab said zero until you opened it, which is the one number
 * it exists to tell you before you do. Written once here so the two cannot disagree.
 */
function checksWhere(companyGroupId: string, entityId?: string | null) {
  return {
    companyGroupId,
    deletedAt: null,
    documentType: { code: 'CHECK' as const },
    ...(entityId ? { entityId } : {}),
  }
}

export function countChecks(companyGroupId: string, entityId?: string | null) {
  return prisma.document.count({ where: checksWhere(companyGroupId, entityId) })
}

export function listChecks(companyGroupId: string, entityId?: string | null) {
  return prisma.document.findMany({
    where: checksWhere(companyGroupId, entityId),
    include: {
      entity: { select: { id: true, code: true, sortOrder: true } },
      vendor: { select: { name: true } },
      batch: { select: { label: true } },
    },
    orderBy: [{ documentDate: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
    take: 500,
  })
}

/**
 * Counts per entity, for the first level of the log.
 *
 * Runs through buildWhere like every other listing, so the Main/Ops Perfection split,
 * a member's restriction to their own documents and the removed-documents view all
 * apply to the counts as well as to the rows. A tile promising 42 documents that opens
 * onto 3 would be worse than no count at all.
 */
export async function countByEntity(companyGroupId: string, filters: LogFilters) {
  const where = await buildWhere(companyGroupId, filters)

  const [groups, entities] = await Promise.all([
    prisma.document.groupBy({ by: ['entityId'], where, _count: { _all: true } }),
    prisma.entity.findMany({
      where: { companyGroupId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, code: true, legalName: true, sortOrder: true, isSegregated: true },
    }),
  ])

  const counts = new Map(groups.map((g) => [g.entityId, g._count._all]))

  const known = entities
    .map((e) => ({ ...e, count: counts.get(e.id) ?? 0 }))
    // An entity with nothing in it is not a place to drill into.
    .filter((e) => e.count > 0)

  const orphans = counts.get(null) ?? 0
  return {
    entities: known,
    /// Documents whose entity was never established. They have to be reachable, or they
    /// are invisible in a screen that navigates by entity.
    unassigned: orphans,
    total: [...counts.values()].reduce((a, b) => a + b, 0),
  }
}

/** Counts per document type within one entity, for the second level. */
export async function countByType(
  companyGroupId: string,
  entityId: string | null,
  filters: LogFilters,
) {
  const where = {
    ...(await buildWhere(companyGroupId, filters)),
    entityId,
  }

  const [groups, types] = await Promise.all([
    prisma.document.groupBy({ by: ['documentTypeId'], where, _count: { _all: true } }),
    prisma.documentType.findMany({
      where: { companyGroupId },
      orderBy: { sortOrder: 'asc' },
      select: { id: true, code: true, label: true },
    }),
  ])

  const counts = new Map(groups.map((g) => [g.documentTypeId, g._count._all]))

  return {
    types: types
      .map((t) => ({ ...t, count: counts.get(t.id) ?? 0 }))
      .filter((t) => t.count > 0),
    untyped: counts.get(null) ?? 0,
    total: [...counts.values()].reduce((a, b) => a + b, 0),
  }
}
