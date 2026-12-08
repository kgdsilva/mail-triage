import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageHelp } from '@/components/page-help'
import { FlowStrip } from '@/components/flow-strip'
import type { ApprovalStatus } from '@/generated/prisma/enums'
import { billCounts, listBills, listHandedTo } from '@/server/approvals'
import { narrowEntityChoice, visibleEntities, visibleEntityIds } from '@/server/scope'
import { canApprove, canSettle, requireSettler } from '@/server/session'
import { prisma } from '@/server/db/client'
import { answerToMe, countToDecide, exchange, handoff, listToDecide, toDecideWhere } from '@/server/to-decide'
import { canAddBill, canTriagePayments } from '@/server/session'
import { AddBill } from '@/components/add-bill'
import { supportsDirectUpload } from '@/server/storage'
import { AccountingTable, type AccountingBill } from '@/components/accounting-table'
import { ToDecideList } from '@/components/to-decide-list'
import { HandedToYou, type Handover } from '@/components/handed-to-you'
import { ChecksTable } from '@/components/checks-table'
import { countChecks, listChecks } from '@/server/documents'
import { CompanyPicker } from '@/components/company-picker'
import { formatMoney } from '@/components/badges'
import { RecurringLine, type Row as RecurringRow } from '@/components/recurring-line'
import { periodOf, previousPeriod, recurringFor } from '@/server/recurring'
import { approverIndex, settler as settlerOf } from '@/server/destinations'
import { whoseTurn } from '@/lib/whose-turn'
import { nearDuplicatesFor } from '@/server/near-duplicates'

export const dynamic = 'force-dynamic'

/**
 * The accountant's three questions, in the order they get asked.
 *
 * What may I pay, what is still stuck with somebody, and what did I already pay. The
 * middle tab is read-only on purpose: its job is to let the accountant see what to chase
 * and who to chase, not to let them clear it themselves — which would undo the one
 * separation this workflow exists to keep.
 */

/*
 * "Handed to you" is here as well as on the approver's screen, for the same reason it
 * had to exist at all: a document is handed to a person, and the person only has the one
 * screen their role lets them open. The accountant cannot reach the shared board — the
 * roles that can were never his — so a notice handed to him with no money on it reached
 * nowhere. Every open handoff in the database today is addressed to him.
 */
/*
 * Five, where there were seven.
 *
 * "Handed to you" was a tab for questions that now sit at the top of the first one, the
 * same move the approver's screen made for the same reason: a tab you have to remember
 * to click is a tab you do not click.
 *
 * Denied and Paid were two tabs for one question — what is finished — and both have
 * since left this screen for the log.
 */
/*
 * Two tabs, and both of them are work.
 *
 * "Waiting on approval" was a tab he never acted on — it was there to tell him what is
 * coming, which is a sentence, not a queue. It is now the line under the list.
 *
 * Paid and Refused were history: nothing in either waits on anybody, and he opened them
 * to look something up, not to do anything. Looking something up is what the log is
 * for, and the log can now be asked both questions — approval=APPROVED&paid=yes, and
 * approval=DENIED — which no screen could answer before. The links below the tabs go
 * straight there, and an old ?tab=paid bookmark is redirected rather than dropped.
 *
 * "Checks received" is money arriving, which is a different job from bills going out,
 * and it has been empty. It appears when something is in it.
 */
const TABS = ['decide', 'ready', 'checks'] as const

/*
 * The two questions the tabs used to answer, as log queries.
 *
 * `paid=yes` is a payment on record, not `status: DONE` — which is what the Paid tab
 * tested, and which a bill can reach without any money having been recorded against it.
 */
const LOG_PAID = '/log?approval=APPROVED&paid=yes'
const LOG_REFUSED = '/log?approval=DENIED'
type Tab = (typeof TABS)[number]

/*
 * "Is it a bill?" rather than "To decide", because the board is already called "Needs a
 * decision" and two screens whose names both mean "somebody must decide" is the thing
 * that made this confusing. The tab is named after the question it answers.
 */
/*
 * The same words the rows use.
 *
 * "Waiting on approval" named a state; the chip on every row in it says "With Eric to
 * approve". Two names for one thing, on the same screen, is how somebody comes to think
 * they are two things — and the tab's real job is to say *not yours*, which naming the
 * person does and naming the state does not.
 *
 * "Done" held both the paid and the refused and said neither. A tab nobody can predict
 * the contents of is a tab nobody opens.
 */
const LABELS: Record<Tab, string> = {
  decide: 'Is it a bill?',
  ready: 'To pay',
  checks: 'Checks received',
}

/**
 * What this tab is, in one line, always visible.
 *
 * It replaces a paragraph under the title that described all five tabs at once — which
 * is a thing nobody reads, and which could not say the one sentence that matters on
 * each: whether what you are looking at is waiting on you.
 */
const BLURBS: Record<Tab, string> = {
  decide:
    'Mail that mentions money, before anyone has said whether it has to be paid. This one is yours to decide.',
  ready:
    'Approved and cleared. These are yours to pay — nothing here is waiting on anybody else.',
  checks: 'Money that came in — cheques received, not bills going out.',
}

export default async function AccountingPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; entity?: string }>
}) {
  const session = await requireSettler()
  const { tab, entity } = await searchParams

  /*
   * Paid and Refused used to be tabs here. Anyone holding a bookmark, or a link somebody
   * pasted into an email, is sent to the same list in the log rather than silently
   * landing on "Is it a bill?" and wondering where their bills went.
   */
  if (tab === 'paid' || tab === 'refused') {
    redirect(tab === 'paid' ? LOG_PAID : LOG_REFUSED)
  }

  /*
   * "To decide" is the landing tab because it is the first question of the day: is this
   * a bill at all. Ready to pay is the second. Before this the decision lived on a
   * different screen the accountant could not even open.
   */
  const active: Tab = TABS.includes(tab as Tab) ? (tab as Tab) : 'decide'
  const scope = await visibleEntityIds(session)
  const chosen = narrowEntityChoice(entity, scope)

  const [bills, counts, entities, settler, approverFor, categories] = await Promise.all([
    /* Cleared and still owed: the only bills this screen now draws. */
    listBills(session, {
      statuses: ['APPROVED'] as ApprovalStatus[],
      entityId: chosen,
      settled: false,
    }),
    billCounts(session, chosen),
    visibleEntities(session),
    settlerOf(session.companyGroupId),
    approverIndex(session.companyGroupId),
    /* What the money was for, for the Add a bill form's own picker. */
    prisma.category.findMany({
      where: { companyGroupId: session.companyGroupId, isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    }),
  ])

  /*
   * Whose turn it is, for every row on this screen.
   *
   * One function over the same bills the three tables each render, so Ready to pay,
   * Waiting on approval and Denied cannot describe the same bill differently — which is
   * exactly what they did before, by each naming a status in its own words.
   */
  /*
   * One walk of a document's events, not one per field. The answer is a single object
   * and reading it twice is two chances for the two halves of one sentence to disagree.
   */
  const answeredOn = (d: Parameters<typeof exchange>[0]) => exchange(d).answered

  const turnOf = (d: (typeof bills)[number]) =>
    whoseTurn({
      approvalStatus: d.approvalStatus,
      settled: d.status === 'DONE',
      holder: d.assignedTo?.name?.trim() || d.assignedTo?.email || null,
      isYou: d.assignedTo?.id === session.userId,
      settler: settler?.name ?? null,
      /*
       * Whether *you* are the one who pays, not whether you are allowed to.
       *
       * canSettle is true for the owner, both administrators and every operator, so the
       * rows read "Approved — with you to pay" to four people who do not pay anything —
       * in the colour that means it is on you. The name on the line is the accountant's,
       * so the test is against that same person, by id rather than by what they are
       * called.
       */
      settlerIsYou: settler?.userId === session.userId,
      approver: approverFor(d.entityId),
    })

  const thisPeriod = periodOf(new Date())
  const [checkRows, checksTotal, decideRows, decideCount, handoverPeople, recurring, handed] =
    await Promise.all([
    active === 'checks' ? listChecks(session.companyGroupId, chosen) : Promise.resolve([]),
    /* Counted whichever tab is open, because the number is how somebody decides whether
       to open it. The list is still fetched only when it is being shown. */
    countChecks(session.companyGroupId, chosen),
    active === 'decide' ? listToDecide(session, chosen) : Promise.resolve([]),
    countToDecide(session, chosen),
    canTriagePayments(session.role)
      ? prisma.membership.findMany({
          where: {
            companyGroupId: session.companyGroupId,
            isActive: true,
            userId: { not: session.userId },
            /*
              Approvers and the accountant belong here too. Leaving them out meant the
              accountant, looking at a notice only the approver could explain, was told
              "I can't pick you" — and the workaround was to make that approver an
              administrator, which quietly dissolved the one control this system has:
              that approving and paying are different people.

              Handing something over is asking for an answer, not transferring the work.
              It stays in whichever queue it was already in; the named person simply gets
              it on their own screen as a question to answer.
            */
            role: { in: ['OWNER', 'ADMIN', 'OPERATOR', 'MEMBER', 'APPROVER', 'ACCOUNTANT'] },
          },
          orderBy: { createdAt: 'asc' },
          select: { user: { select: { id: true, name: true, email: true } } },
        })
      : Promise.resolve([]),
    /*
     * Two months, not one. A retainer missed in September is still owed in October, and
     * a list that resets on the 1st is how a missed month stops existing.
     */
    recurringFor(session.companyGroupId, [previousPeriod(thisPeriod), thisPeriod], scope),
    // Anything already sitting in "Is it a bill?" is not repeated here: on this screen
    // that queue already shows the question and who asked it.
    active === 'decide'
      ? listHandedTo(session, toDecideWhere(session.companyGroupId))
      : Promise.resolve([]),
  ])

  /*
   * The replies to questions this person asked, read from the same rows the queue below
   * is built from — so the block and the list cannot disagree about what is there.
   */
  const myAnswers = decideRows
    .map((d) => {
      const answer = answerToMe(d, session.userId)
      return answer
        ? {
            id: d.id,
            title: d.finalFilename ?? d.originalFilename,
            companyCode: d.entity?.code ?? null,
            ...answer,
          }
        : null
    })
    .filter((a): a is NonNullable<typeof a> => a !== null)

  const handovers: Handover[] = handed.map((d) => ({
    id: d.id,
    title: d.finalFilename ?? d.originalFilename,
    companyCode: d.entity?.code ?? null,
    /*
     * The question somebody wrote when they handed it over, read from the event.
     *
     * It used to be `internalNotes`, which is whatever text the document happens to
     * carry — so an imported row turned up on this list asking "Imported from the
     * historical log — action taken: Pending review." Nobody asked that.
     */
    question: exchange(d).asked?.note ?? null,
    receivedDate: d.createdAt.toISOString(),
    hasFile: Boolean(d.storageKey),
  }))

  const count: Record<Tab, number> = {
    decide: decideCount,
    ready: counts.approvedUnpaid,
    checks: checksTotal,
  }

  /** What is with an approver — a sentence under the list, not a queue of its own. */
  const withApprover = counts.pending + counts.needsReview

  const readyTotal = bills.reduce((sum, b) => sum + Number(b.amount ?? 0), 0)

  /*
   * One lookup for whichever list this tab is about to draw. Both queues reach it: the
   * accountant decides a bill exists on one tab and pays it on another, and a warning
   * that only appeared on one of them would be missed on whichever he was looking at.
   */
  const duplicates = await nearDuplicatesFor(session.companyGroupId, [
    ...bills.map((d) => d.id),
    ...decideRows.map((d) => d.id),
  ])

  const accountingRows: AccountingBill[] = bills.map((d) => ({
    id: d.id,
    title: d.finalFilename ?? d.originalFilename,
    vendorName: d.vendor?.name ?? d.payeeName ?? null,
    invoiceNumber: d.invoiceNumber,
    amount: d.amount === null ? null : formatMoney(d.amount),
    // Two decimals, so the form shows 486.90 rather than the Decimal's own 486.9 —
    // which reads like a typo next to a column of money.
    amountRaw: d.amount === null ? null : Number(d.amount.toString()).toFixed(2),
    entityId: d.entityId,
    entityCode: d.entity?.code ?? null,
    companyName: d.entity?.legalName ?? null,
    entityIndex: d.entity?.sortOrder ?? 0,
    dueDate: d.dueDate ? d.dueDate.toISOString().slice(0, 10) : null,
    receivedDate: d.createdAt.toISOString(),
    categoryName: d.category?.name ?? d.documentType?.label ?? null,
    approvedBy: d.approvalDecidedBy?.name ?? d.approvalDecidedBy?.email ?? null,
    approvedAt: d.approvalDecidedAt?.toISOString() ?? null,
    hasFile: Boolean(d.storageKey),
    payment: d.payments[0]
      ? {
          paidOn: d.payments[0].paidOn.toISOString().slice(0, 10),
          amount: d.payments[0].amount.toString(),
          method: d.payments[0].method,
          reference: d.payments[0].reference,
        }
      : null,
    approvalNote: d.approvalNote,
    turn: turnOf(d),
    duplicates: duplicates.get(d.id) ?? [],
    receipts: d.linksTo.map((l) => ({
      id: l.fromDocument.id,
      name: l.fromDocument.originalFilename,
    })),
    refusal:
      d.approvalStatus === 'DENIED'
        ? {
            by: d.approvalDecidedBy?.name ?? d.approvalDecidedBy?.email ?? null,
            at: d.approvalDecidedAt?.toISOString() ?? null,
            note: d.approvalNote,
          }
        : null,
  }))

  const monthName = (period: string) =>
    new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'long',
      timeZone: 'UTC',
    })

  const recurringRows: RecurringRow[] = recurring.map((r) => ({
    id: r.id,
    payeeName: r.payeeName,
    entityCode: r.entityCode,
    amount: r.amount === null ? null : formatMoney(r.amount),
    // Blank when the amount varies, so the form asks rather than suggesting a figure
    // somebody would accept without checking.
    rawAmount: r.amount === null ? '' : Number(r.amount.toString()).toFixed(2),
    period: r.period,
    periodLabel: monthName(r.period),
    dueLabel: `due ${r.dueDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`,
    daysLate: r.daysLate,
    paid: r.paid
      ? {
          amount: formatMoney(r.paid.amount),
          paidOn: r.paid.paidOn.toLocaleDateString('en-US', { timeZone: 'UTC' }),
          recordedBy: r.paid.recordedBy,
        }
      : null,
  }))

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <header>
        <h1 className="text-[26px] font-bold tracking-tight text-navy-900">Accounting</h1>
        <p className="mt-1 text-sm text-muted">{BLURBS[active]}</p>
      </header>

      {/*
        The step this tab actually is.
        'waiting' pointed at Payment, which is the one tab on this screen where the
        money is explicitly *not* at the payment step — the strip and the tab were
        contradicting each other on the same screen, which is worse than neither.
      */}
      <FlowStrip
        current={
          active === 'decide'
            ? 'decide'
            : active === 'checks'
              ? 'paid'
              : 'pay'
        }
        role={session.role}
      />

      {/* One per tab: the six answer six different questions. */}
      <PageHelp topic={`accounting.${active}`} />

      {/* Above the tabs, so it is read on the way to whatever the accountant came for:
          these are the only bills that nothing in the post will ever remind anyone of. */}
      <RecurringLine rows={recurringRows} canSettle={canSettle(session.role)} />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
          {/* Cheques coming in only earn a tab when something is in it, or when it is
              the tab being read. Money arriving is a different job from bills going
              out, and an empty one was taking a fifth of the row. */}
          {TABS.filter((t) => t !== 'checks' || count.checks > 0 || active === 'checks').map((t) => {
            const on = t === active
            return (
              <Link
                key={t}
                href={`/accounting?tab=${t}${chosen ? `&entity=${chosen}` : ''}`}
                aria-current={on ? 'page' : undefined}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition-colors ${
                  on
                    ? 'bg-navy-700 text-white'
                    : 'text-muted hover:bg-navy-50 hover:text-navy-700 active:bg-navy-100'
                }`}
              >
                {LABELS[t]}
                <span
                  className={`tabular rounded-full px-1.5 text-[11px] font-bold ${
                    on
                      ? 'bg-white/20 text-white'
                      : t === 'ready' && count[t] > 0
                        ? 'bg-ok-100 text-ok-700'
                        : 'bg-line-soft text-muted'
                  }`}
                >
                  {count[t]}
                </span>
              </Link>
            )
          })}
        </div>

        <CompanyPicker entities={entities} value={chosen} />

        {/*
          Where the two retired tabs went. A link rather than a tab, because neither is
          work: nothing in either is waiting on him, and he came to look something up.
          Shown with their counts so the screen still says how much is there.
        */}
        <span className="flex items-center gap-3 text-[12.5px] text-subtle">
          <Link href={LOG_PAID} className="underline hover:text-navy-700">
            {counts.paid} paid
          </Link>
          <Link href={LOG_REFUSED} className="underline hover:text-navy-700">
            {counts.denied} refused
          </Link>
        </span>

        {active === 'ready' && readyTotal > 0 && (
          <span className="tabular rounded-full bg-ok-100 px-3 py-1.5 text-[12.5px] font-semibold text-ok-700">
            {formatMoney({ toString: () => String(readyTotal) })} cleared to pay
          </span>
        )}
      </div>

      {/* The way in for a bill that did not arrive as post. */}
      {canAddBill(session.role) && (
        <AddBill entities={entities} categories={categories} direct={supportsDirectUpload()} />
      )}

      {active === 'checks' ? (
        <ChecksTable rows={checkRows} />
      ) : active === 'decide' ? (
        <>
          {/*
            Answers to questions you asked, above the queue they are about.

            Answering clears the assignment and the document returns looking exactly as
            it left: the reply was a green line on one row of thirty-six, with no count
            and no heading. Nothing on this screen changed when it arrived — the tab's
            number does not move, because the document was already being counted — so
            the only thing that announced it was the twice-daily email.
          */}
          {myAnswers.length > 0 && (
            <section className="mb-3 space-y-1.5">
              <h2 className="px-1 text-[12.5px] font-bold uppercase tracking-wide text-ok-700">
                Answers for you · {myAnswers.length}
              </h2>
              {myAnswers.map((a) => (
                <div key={a.id} className="rounded-xl border border-ok-700/30 bg-ok-100 px-3 py-2.5">
                  <p className="text-[13px] text-ok-700">
                    <span className="font-bold">{a.by} answered:</span> {a.note}
                  </p>
                  {a.asked && (
                    <p className="mt-0.5 text-[12px] text-ok-700/80">You asked: {a.asked}</p>
                  )}
                  <p className="mt-1 truncate text-[12px] text-muted">
                    {a.companyCode ? `${a.companyCode} · ` : ''}
                    {a.title} — decide it below.
                  </p>
                </div>
              ))}
            </section>
          )}

          {/* The questions somebody put your name on, above the queue they are about. */}
          {handovers.length > 0 && (
            <section className="mb-3 space-y-2">
              <h2 className="px-1 text-[12.5px] font-bold uppercase tracking-wide text-amber-800">
                Questions for you · {handovers.length}
              </h2>
              <HandedToYou items={handovers} />
            </section>
          )}
          <ToDecideList
          rows={decideRows.map((d) => {
            // Each read once, because both are two halves of one sentence.
            const handed = handoff(d, session.userId)
            const answered = answeredOn(d)
            return {
            id: d.id,
            title: d.finalFilename ?? d.originalFilename,
            vendorName: d.vendor?.name ?? d.payeeName ?? null,
            amount: d.amount === null ? null : d.amount.toString(),
            dueDate: d.dueDate ? d.dueDate.toISOString().slice(0, 10) : null,
            receivedDate: d.createdAt.toISOString(),
            entityCode: d.entity?.code ?? null,
            companyName: d.entity?.legalName ?? null,
            entityIndex: d.entity?.sortOrder ?? 0,
            typeLabel: d.documentType?.label ?? null,
            categoryName: d.category?.name ?? null,
            summary: d.summaryNote,
            hasFile: Boolean(d.storageKey),
            handedBy: handed?.by ?? null,
            handNote: handed?.note ?? null,
            answeredBy: answered?.by ?? null,
            answerNote: answered?.note ?? null,
            duplicates: duplicates.get(d.id) ?? [],
            }
          })}
          people={handoverPeople.map((m) => ({
            id: m.user.id,
            name: m.user.name ?? m.user.email,
          }))}
          canAct={canTriagePayments(session.role)}
          />
        </>
      ) : (
        <AccountingTable
          bills={accountingRows}
          mode={active === 'ready' ? 'ready' : 'done'}
          entities={entities}
          canSettle={canSettle(session.role)}
        />
      )}

      {/*
        What is with an approver, as a sentence.

        It was a tab he never acted on — it existed to tell him what is coming, and a
        queue is the wrong shape for that. One line, under the list he is actually
        working, says the same thing without asking to be opened.
      */}
      {withApprover > 0 && active !== 'checks' && (
        <p className="text-[12.5px] text-muted">
          {withApprover} bill{withApprover === 1 ? ' is' : 's are'} with an approver.
        </p>
      )}

      {canApprove(session.role) && (
        <p className="text-[12.5px] text-subtle">
          You can also approve, because you are an administrator. The accountant role
          cannot — approving and paying are deliberately different people.
        </p>
      )}
    </div>
  )
}
