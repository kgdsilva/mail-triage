'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { ArrowRight, Ban, Check, FileText, Share2 } from 'lucide-react'
import {
  markNeedsOtherAction,
  markNeedsPayment,
  markNotABill,
} from '@/server/actions/to-decide'
import { EntityBadge, formatMoney } from '@/components/badges'
import { PdfFrame } from '@/components/pdf-peek'
import { DUE_TONE, describeDue } from '@/lib/due'
import { BTN } from '@/lib/theme'
import { DuplicateWarning } from '@/components/duplicate-warning'
import type { NearMatch } from '@/server/near-duplicates'

/**
 * "Is this a bill, and does it have to be paid?" — answered one document at a time.
 *
 * Three buttons, because there are three answers, and the screen says which is which
 * rather than making the reader infer it from a disposition name. Two of the three ask a
 * follow-up before they commit: a refusal needs a reason and a handoff needs a person,
 * and both are the part somebody reads back later.
 */

export type DecideRow = {
  id: string
  title: string
  vendorName: string | null
  amount: string | null
  /** ISO date or null — the deadline this is sorted by. */
  dueDate: string | null
  receivedDate: string
  entityCode: string | null
  companyName: string | null
  entityIndex: number
  typeLabel: string | null
  categoryName: string | null
  summary: string | null
  hasFile: boolean
  /** Set when somebody handed it over rather than the reader routing it. */
  handedBy: string | null
  handNote: string | null
  /** Set once the person it was handed to has replied. */
  answeredBy: string | null
  answerNote: string | null
  /** Others that might be this same bill. Shown, never acted on. */
  duplicates: NearMatch[]
}

const WHY = [
  { key: 'statement', label: 'Statement or FYI' },
  { key: 'spam', label: 'Solicitation' },
  { key: 'check', label: 'Cheque received' },
  { key: 'not-ours', label: 'Not company mail' },
  { key: 'other', label: 'Other' },
]

export function ToDecideList({
  rows,
  people,
  canAct,
}: {
  rows: DecideRow[]
  /** Who a document can be handed to. */
  people: { id: string; name: string }[]
  /**
   * Whether this reader may actually answer the question this screen asks.
   *
   * Opening Accounting is wider than deciding on it — an operator or a member can read
   * the queue, and only the accountant and the administrators can rule on it. The three
   * buttons were drawn for everybody, and pressing one as an operator did not fail with
   * a message: `requirePaymentTriage` redirects, so the screen simply vanished and
   * dropped them on the home page with no idea why.
   */
  canAct: boolean
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-surface/60 px-6 py-14 text-center">
        <h3 className="text-[15px] font-bold text-navy-900">Nothing waiting on a decision.</h3>
        <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">
          Bills and notices appear here as they are read, soonest deadline first.
        </p>
      </div>
    )
  }

  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <Row key={row.id} row={row} people={people} canAct={canAct} />
      ))}
    </ul>
  )
}

function Row({
  row,
  people,
  canAct,
}: {
  row: DecideRow
  people: { id: string; name: string }[]
  canAct: boolean
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [asking, setAsking] = useState<'why' | 'who' | 'amount' | null>(null)
  /*
   * Suggested from the summary the reader wrote.
   *
   * The figure is usually in there — "total due $174.27 (principal $147.69 + collection
   * fee $26.58)" — even when the reader would not commit it to the amount field,
   * because a number inside a sentence is not the same as a number on a line marked
   * Total. The largest one is the right guess for that example and for most of them,
   * and it is offered for confirmation rather than filled in silently: the accountant
   * is reading the document anyway, and the figure an approver clears should be one a
   * person looked at.
   */
  const suggested = (() => {
    const found = (row.summary ?? '').match(/\$\s?[0-9][0-9,]*(?:\.[0-9]{2})?/g)
    if (!found) return ''
    const best = found
      .map((m) => Number(m.replace(/[^0-9.]/g, '')))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => b - a)[0]
    return best ? best.toFixed(2) : ''
  })()
  const [amount, setAmount] = useState(suggested)
  const [note, setNote] = useState('')
  const [who, setWho] = useState(people[0]?.id ?? '')
  const [error, setError] = useState<string | null>(null)
  // Where it went, kept on the row that is about to disappear from this list. The row
  // leaves on the next refresh; the sentence is what remains of it.
  const [went, setWent] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  const due = describeDue(row.dueDate)

  function act(fn: () => Promise<{ ok: boolean; error?: string; went?: string }>) {
    setError(null)
    start(async () => {
      const res = await fn()
      if (!res.ok) setError(res.error ?? 'That did not work.')
      else {
        setAsking(null)
        setWent(res.went ?? null)
        router.refresh()
      }
    })
  }

  return (
    <li className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {row.entityCode && (
              <EntityBadge code={row.entityCode} index={row.entityIndex} />
            )}
            <span className="text-[14px] font-bold text-navy-900">
              {row.vendorName ?? row.title}
            </span>
            {row.typeLabel && (
              <span className="rounded bg-line-soft px-1.5 py-0.5 text-[11px] font-semibold text-muted">
                {row.typeLabel}
              </span>
            )}
          </div>

          {row.summary && (
            <p className="mt-1 line-clamp-2 text-[12.5px] text-muted">{row.summary}</p>
          )}

          {/* Before "Send to approver" is pressed, because that is the click that sets a
              second payment of the same bill in motion. */}
          {row.duplicates.length > 0 && (
            <div className="mt-1.5">
              <DuplicateWarning matches={row.duplicates} />
            </div>
          )}

          {/* Who handed it over, which is the first thing you want to know. */}
          {row.handedBy && (
            <p className="mt-1 rounded-lg bg-navy-50 px-2.5 py-1.5 text-[12.5px] text-navy-900">
              <span className="font-semibold">{row.handedBy} passed this to you</span>
              {row.handNote ? `: ${row.handNote}` : '.'}
            </p>
          )}

          {/*
            The reply to a question you asked.
            This is the row you get your document back on, and until now it came back
            looking exactly as it left: answering clears the assignment, so the handoff
            line above goes quiet and the answer itself was only in the history page.
          */}
          {row.answeredBy && (
            <p className="mt-1 rounded-lg bg-ok-100 px-2.5 py-1.5 text-[12.5px] text-ok-700">
              <span className="font-semibold">{row.answeredBy} answered</span>
              {row.answerNote ? `: ${row.answerNote}` : '.'}
            </p>
          )}
        </div>

        <div className="flex flex-none flex-col items-end gap-1">
          <span className="text-[15px] font-bold tabular-nums text-navy-900">
            {row.amount ? formatMoney(row.amount) : '—'}
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11.5px] ${DUE_TONE[due.tone]}`}
            title={due.exact || undefined}
          >
            {due.text}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2">
        {canAct ? (
          <>
            {/*
              With no amount on the document, this asks for one instead of refusing.
              It used to say "put the amount on it first" to the one person who could
              not: the amount lives on the classify screen, which is triage, and this
              desk is the accountant's.
            */}
            <button
              type="button"
              className={BTN.done}
              disabled={pending}
              onClick={() =>
                row.amount
                  ? act(() => markNeedsPayment(row.id))
                  : setAsking((v) => (v === 'amount' ? null : 'amount'))
              }
            >
              <Check className="size-3.5" aria-hidden />
              Send to approver
            </button>
            <button
              type="button"
              className={BTN.secondary}
              onClick={() => setAsking((v) => (v === 'why' ? null : 'why'))}
            >
              <Ban className="size-3.5" aria-hidden />
              Not a bill
            </button>
            <button
              type="button"
              className={BTN.secondary}
              onClick={() => setAsking((v) => (v === 'who' ? null : 'who'))}
            >
              <Share2 className="size-3.5" aria-hidden />
              Needs other action
            </button>
          </>
        ) : (
          <span className="text-[12px] text-subtle">
            Waiting on the accountant to say what this is.
          </span>
        )}

        {/*
          Preview stays a button: on this screen you often cannot answer "is it a bill?"
          without reading the thing. History is a quiet link, because it answers a
          question nobody asks while deciding.
        */}
        {row.hasFile && (
          <button type="button" className={`${BTN.quiet} ml-auto`} onClick={() => setOpen((v) => !v)}>
            <FileText className="size-3.5" aria-hidden />
            {open ? 'Hide' : 'Preview'}
          </button>
        )}
        <Link
          href={`/history/${row.id}`}
          className={`text-[12px] text-subtle underline ${row.hasFile ? '' : 'ml-auto'}`}
        >
          History
        </Link>
      </div>

      {asking === 'amount' && (
        <div className="border-t border-line-soft bg-canvas px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-semibold text-muted">How much is owed?</span>
            <span className="text-[12.5px] text-subtle">$</span>
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && amount.trim()) {
                  act(() => markNeedsPayment(row.id, undefined, amount))
                }
              }}
              inputMode="decimal"
              placeholder="174.27"
              autoFocus
              className="tabular w-28 rounded-lg border border-line bg-surface px-2 py-1.5 text-[13px]"
            />
            <button
              type="button"
              className={BTN.done}
              disabled={pending || !amount.trim()}
              onClick={() => act(() => markNeedsPayment(row.id, undefined, amount))}
            >
              <Check className="size-3.5" aria-hidden />
              Send to approver
            </button>
            <button type="button" className={BTN.quiet} onClick={() => setAsking(null)}>
              Cancel
            </button>
          </div>
          <p className="mt-1.5 text-[11.5px] text-subtle">
            {suggested
              ? 'Read off the document. Check it against the invoice before sending — the approver clears this figure.'
              : 'The approver clears this figure, so it has to be what is actually owed.'}
          </p>
        </div>
      )}

      {asking === 'why' && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft bg-canvas px-3 py-2.5">
          <span className="text-[12px] font-semibold text-muted">Why is it not a bill?</span>
          {WHY.map((w) => (
            <button
              key={w.key}
              type="button"
              disabled={pending}
              className={BTN.quiet}
              onClick={() => act(() => markNotABill(row.id, w.key))}
            >
              {w.label}
            </button>
          ))}
        </div>
      )}

      {asking === 'who' && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft bg-canvas px-3 py-2.5">
          <select
            value={who}
            onChange={(e) => setWho(e.target.value)}
            className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[13px]"
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="What do they need to do?"
            className="min-w-48 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px]"
          />
          <button
            type="button"
            className={BTN.primary}
            disabled={pending || !who || note.trim().length < 3}
            onClick={() => act(() => markNeedsOtherAction(row.id, who, note))}
          >
            {pending ? 'Sending…' : 'Hand it over'}
          </button>
        </div>
      )}

      {error && (
        <p className="border-t border-line-soft bg-danger-100 px-3 py-2 text-[12.5px] text-danger-700">
          {error}
        </p>
      )}

      {went && (
        <p className="flex items-start gap-1.5 border-t border-line-soft bg-ok-100 px-3 py-2 text-[12.5px] font-semibold text-ok-700">
          <ArrowRight className="mt-px size-3.5 flex-none" aria-hidden />
          {went}
        </p>
      )}

      {open && row.hasFile && (
        <div className="border-t border-line-soft p-3">
          <PdfFrame id={row.id} title={row.vendorName ?? row.title} hasFile={row.hasFile} />
        </div>
      )}
    </li>
  )
}
