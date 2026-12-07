'use client'

import { useEffect, useState, useTransition } from 'react'
import {
  Ban,
  Check,
  CircleHelp,
  Download,
  History,
  X,
} from 'lucide-react'
import {
  approveAndRecordCardPayment,
  approveBill,
  denyBill,
  flagForReview,
} from '@/server/actions/approvals'
import { PdfFrame } from '@/components/pdf-peek'
import { formatDate } from '@/components/badges'
import { DUE_TONE, describeDue } from '@/lib/due'
import { BTN, entityColor } from '@/lib/theme'

import type { NearMatch } from '@/server/near-duplicates'
import { DuplicateWarning } from '@/components/duplicate-warning'

export type PanelBill = {
  id: string
  title: string
  vendorName: string | null
  invoiceNumber: string | null
  amount: string | null
  companyCode: string | null
  companyName: string | null
  companyIndex: number
  dueDate: string | null
  receivedDate: string
  categoryName: string | null
  status: 'PENDING' | 'APPROVED' | 'DENIED' | 'NEEDS_REVIEW'
  note: string | null
  decidedBy: string | null
  decidedAt: string | null
  hasFile: boolean
  /** Other documents that might be this same bill. Advisory; never blocks a decision. */
  duplicates?: NearMatch[]
  /** The reply to the question on this bill, once somebody has written one. */
  answeredBy?: string | null
  answerNote?: string | null
  /** Who asked the question, when it was not the person reading. Null means you. */
  askedBy?: string | null
  /** Anything filed with this bill — the receipts behind one reimbursement. */
  receipts?: { id: string; name: string }[]
  /** What the document says it is, and on a report what the total is made of. */
  summary?: string | null
}

export const STATUS_LABEL: Record<PanelBill['status'], string> = {
  PENDING: 'Pending approval',
  APPROVED: 'Approved',
  DENIED: 'Denied',
  NEEDS_REVIEW: 'Question asked',
}

export const STATUS_TONE: Record<PanelBill['status'], string> = {
  PENDING: 'bg-navy-100 text-navy-900',
  APPROVED: 'bg-ok-100 text-ok-700',
  DENIED: 'bg-danger-100 text-danger-700',
  NEEDS_REVIEW: 'bg-gold-100 text-gold-800',
}

/**
 * The bill, opened.
 *
 * The invoice gets the right-hand two thirds because reading it is the decision, and the
 * three answers sit at the top where the eye already is rather than below a document
 * somebody has just finished scrolling. Full screen on a phone: a 640px panel on a
 * 375px screen is a panel nobody can read.
 */
export function BillPanel({
  bill,
  canDecide,
  showCompany,
  onClose,
  onDecided,
  initialAsking,
}: {
  bill: PanelBill
  canDecide: boolean
  showCompany: boolean
  onClose: () => void
  /**
   * Hands control back so the list can move to the next bill, or close — carrying the
   * sentence that says where the bill just went. The panel cannot show it itself: it is
   * closing, and a message that disappears with the thing it describes was never read.
   */
  onDecided: (went?: string | null) => void
  /**
   * Open with the note already asking. The keyboard shortcuts for deny and needs
   * review land here: pressing D should put the cursor in the box, not make somebody
   * find the button they just asked for.
   */
  initialAsking?: 'DENIED' | 'NEEDS_REVIEW' | null
}) {
  type Asking = 'DENIED' | 'NEEDS_REVIEW' | 'APPROVE_NOTE' | 'CARD'
  const [asking, setAsking] = useState<Asking | null>(initialAsking ?? null)
  // Only used by the card flow, where both are required.
  const [method, setMethod] = useState('')
  const [last4, setLast4] = useState('')
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const due = describeDue(bill.dueDate)

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])

  function act(fn: () => Promise<{ ok: boolean; error?: string; went?: string }>) {
    setError(null)
    startTransition(async () => {
      const res = await fn()
      if (!res.ok) {
        // A failure keeps the panel where it is. Advancing past a bill that did not
        // actually get decided is how one silently stays in the pile.
        setError(res.error ?? 'That did not go through.')
        return
      }
      setAsking(null)
      setNote('')
      onDecided(res.went ?? null)
    })
  }

  return (
    <div className="fixed inset-0 z-40 flex">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="hidden flex-1 bg-navy-900/25 md:block"
      />

      <aside className="flex w-full flex-col bg-surface shadow-[0_0_40px_rgba(18,40,74,0.25)] md:w-[clamp(540px,52vw,780px)]">
        <header className="border-b border-line px-4 py-3">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {showCompany && bill.companyCode && (
                  <span
                    title={bill.companyName ?? bill.companyCode}
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${entityColor(
                      bill.companyCode,
                      bill.companyIndex,
                    )}`}
                  >
                    {bill.companyCode}
                  </span>
                )}
                <h2 className="truncate text-[17px] font-bold tracking-tight text-navy-900">
                  {bill.vendorName ?? bill.title}
                </h2>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_TONE[bill.status]}`}
                >
                  {STATUS_LABEL[bill.status]}
                </span>
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
                <span className="tabular text-[16px] font-extrabold text-navy-900">
                  {bill.amount ?? '—'}
                </span>
                <span title={due.exact} className={`cursor-help rounded-full px-2 py-0.5 ${DUE_TONE[due.tone]}`}>
                  {due.text}
                </span>
                <span>Invoice {bill.invoiceNumber ?? '—'}</span>
                <span>{bill.categoryName ?? 'Uncategorised'}</span>
                <span>Received {formatDate(new Date(bill.receivedDate))}</span>
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid size-8 flex-none place-items-center rounded-lg text-muted transition-colors hover:bg-navy-50 hover:text-navy-700"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>

          {/*
            What it is, in the words of whoever put it there.

            An expense report arrives as one figure — $183.40 — and the breakdown is the
            only thing that says what that figure is. Approving a total you cannot see
            the parts of is the thing this screen is supposed to prevent, and until now
            the note was written, stored, and shown on every screen except this one.
          */}
          {bill.summary?.trim() && (
            <p className="mt-3 whitespace-pre-line rounded-lg bg-navy-50 px-3 py-2 text-[12.5px] leading-relaxed text-navy-900">
              {bill.summary}
            </p>
          )}

          {/*
            What was filed with it, above the buttons.
            An approver asked to clear one cheque for three receipts has to be able to
            see the three, and the panel is where a decision is made.
          */}
          {/*
            Every file, counted the way the person who attached them counts.

            This listed only the extras, under "Filed with this bill · 1" — because the
            first file attached becomes the bill's own document and the rest are filed
            beside it. That is right, and the heading made it read as wrong: somebody
            who attached two receipts saw the number 1 and a single name that was not
            the one they were looking at, and concluded a file had been lost. We spent
            an afternoon on exactly that reading, about a bill where nothing was wrong.

            So the invoice is named here too, first, and said to be the invoice. Two
            files attached now say two.
          */}
          {bill.receipts && bill.receipts.length > 0 && (
            <div className="mt-3 rounded-lg border border-line bg-canvas px-3 py-2">
              <p className="text-[12px] font-bold uppercase tracking-wide text-subtle">
                Attached · {bill.receipts.length + 1}
              </p>
              <ul className="mt-1 space-y-0.5">
                <li>
                  <a
                    href={`/api/files/${bill.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[12.5px] font-semibold text-navy-700 underline"
                  >
                    {bill.title}
                  </a>
                  <span className="ml-1.5 text-[11.5px] text-subtle">the invoice</span>
                </li>
                {bill.receipts.map((r) => (
                  <li key={r.id}>
                    <a
                      href={`/api/files/${r.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[12.5px] font-semibold text-navy-700 underline"
                    >
                      {r.name}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Above the buttons, because it is the one thing that should be read before
              the Approve key is pressed — and this panel is where that happens. */}
          {bill.duplicates && bill.duplicates.length > 0 && (
            <div className="mt-3">
              <DuplicateWarning matches={bill.duplicates} />
            </div>
          )}

          {canDecide && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {bill.status !== 'APPROVED' && (
                <button
                  type="button"
                  className={BTN.done}
                  disabled={pending}
                  onClick={() => act(() => approveBill(bill.id))}
                >
                  <Check className="size-3.5" aria-hidden />
                  Approve
                </button>
              )}
              <button
                type="button"
                className={BTN.secondary}
                onClick={() => setAsking((v) => (v === 'NEEDS_REVIEW' ? null : 'NEEDS_REVIEW'))}
              >
                <CircleHelp className="size-3.5" aria-hidden />
                Ask and send back
              </button>
              <button
                type="button"
                onClick={() => setAsking((v) => (v === 'DENIED' ? null : 'DENIED'))}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-danger-500 bg-surface px-3.5 py-2 text-[13px] font-semibold text-danger-700 transition-colors hover:bg-danger-100 active:bg-danger-100"
              >
                <Ban className="size-3.5" aria-hidden />
                Deny
              </button>

              <a
                href={`/api/files/${bill.id}?download=1`}
                className={`${BTN.quiet} ml-auto`}
                title="Download the invoice"
              >
                <Download className="size-3.5" aria-hidden />
                Download
              </a>
              <a href={`/history/${bill.id}`} className={BTN.quiet} title="Full history">
                <History className="size-3.5" aria-hidden />
                History
              </a>
            </div>
          )}

          {/*
            The two approvals that are not the ordinary one, as words under the row.

            Approving stays one click, and these are the exceptions: a note for whoever
            pays it, and a bill already charged to a card at the till. As buttons beside
            Approve they made a row of five things that all began with the same verb, and
            an approver reading it had to tell three kinds of yes apart before pressing
            any of them.
          */}
          {canDecide && bill.status !== 'APPROVED' && (
            <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[12px] text-subtle">
              <button
                type="button"
                onClick={() => setAsking((v) => (v === 'APPROVE_NOTE' ? null : 'APPROVE_NOTE'))}
                className="font-semibold text-navy-700 underline"
              >
                Approve with a note
              </button>
              <button
                type="button"
                onClick={() => setAsking((v) => (v === 'CARD' ? null : 'CARD'))}
                className="font-semibold text-navy-700 underline"
              >
                Approve — paid by card
              </button>
            </p>
          )}

          {/* Approve, with something to say to whoever pays it. Note optional. */}
          {asking === 'APPROVE_NOTE' && (
            <div className="mt-3 rounded-xl border border-line bg-canvas p-2.5">
              <label className="block text-[12px] font-semibold text-muted">
                Anything the person paying should know?
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input
                  autoFocus
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Pay this with the Munar card"
                  className="min-w-48 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] outline-none focus:border-navy-500"
                />
                <button
                  type="button"
                  className={BTN.done}
                  disabled={pending}
                  onClick={() => act(() => approveBill(bill.id, note))}
                >
                  {pending ? 'Approving…' : 'Approve'}
                </button>
                <button type="button" className={BTN.quiet} onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </div>
              <p className="mt-1 text-[11.5px] text-subtle">
                Optional. It appears on the bill in Accounting and stays in its history.
              </p>
            </div>
          )}

          {/*
            The card flow. Both fields are required: a payment recorded as "paid,
            somehow" cannot be reconciled against a statement, and this is the one path
            where the same person approves and pays.
          */}
          {asking === 'CARD' && (
            <div className="mt-3 rounded-xl border border-gold-500 bg-gold-50 p-2.5">
              <label className="block text-[12px] font-semibold text-navy-900">
                Already paid — record the card that paid it
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input
                  autoFocus
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  placeholder="Amex — Munar"
                  className="min-w-40 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] outline-none focus:border-navy-500"
                />
                <input
                  value={last4}
                  onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="1234"
                  inputMode="numeric"
                  className="w-24 rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[13px] outline-none focus:border-navy-500"
                />
                <button
                  type="button"
                  className={BTN.done}
                  disabled={pending || method.trim().length < 2 || last4.length !== 4}
                  onClick={() =>
                    act(() =>
                      approveAndRecordCardPayment(bill.id, {
                        method,
                        reference: last4,
                        note: note.trim() || undefined,
                      }),
                    )
                  }
                >
                  {pending ? 'Recording…' : 'Approve and record as paid'}
                </button>
                <button type="button" className={BTN.quiet} onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </div>
              <p className="mt-1 text-[11.5px] text-navy-900">
                Last four digits of the card. This skips the accountant, so it is only for
                money that has already left — never for a cheque or a transfer.
              </p>
            </div>
          )}

          {/* The note is still required, and still the whole content of a refusal. */}
          {(asking === 'DENIED' || asking === 'NEEDS_REVIEW') && (
            <div className="mt-3 rounded-xl border border-line bg-canvas p-2.5">
              <label className="block text-[12px] font-semibold text-muted">
                {asking === 'DENIED' ? 'Why are you denying this?' : 'What needs checking?'}
              </label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input
                  autoFocus
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={
                    asking === 'DENIED' ? 'Duplicate of last month' : 'Is this the right company?'
                  }
                  className="min-w-48 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] outline-none focus:border-navy-500"
                />
                <button
                  type="button"
                  className={BTN.primary}
                  disabled={pending || note.trim().length < 3}
                  onClick={() =>
                    act(() =>
                      asking === 'DENIED'
                        ? denyBill(bill.id, note)
                        : flagForReview(bill.id, note),
                    )
                  }
                >
                  {pending ? 'Sending…' : 'Send the question'}
                </button>
                <button type="button" className={BTN.quiet} onClick={() => setAsking(null)}>
                  Cancel
                </button>
              </div>
              <p className="mt-1 text-[11.5px] text-subtle">
                The note goes back with the bill and stays in its history.
              </p>
            </div>
          )}

          {bill.note && (
            <p className="mt-3 rounded-lg bg-gold-100/60 px-3 py-2 text-[12.5px] text-gold-800">
              <span className="font-bold">
                {STATUS_LABEL[bill.status]}
                {bill.decidedBy ? ` by ${bill.decidedBy}` : ''}
                {bill.decidedAt ? ` on ${formatDate(new Date(bill.decidedAt))}` : ''}
              </span>{' '}
              — {bill.note}
            </p>
          )}

          {bill.status === 'APPROVED' && bill.decidedBy && (
            <p className="mt-3 rounded-lg bg-ok-100/60 px-3 py-1.5 text-[12px] text-ok-700">
              Approved by {bill.decidedBy}
              {bill.decidedAt ? ` on ${formatDate(new Date(bill.decidedAt))}` : ''}
            </p>
          )}

          {error && <p className="mt-2 text-[12px] text-danger-700">{error}</p>}
        </header>

        <div className="min-h-0 flex-1 bg-line-soft p-3">
          <PdfFrame id={bill.id} title={bill.title} hasFile={bill.hasFile} fill />
        </div>
      </aside>
    </div>
  )
}
