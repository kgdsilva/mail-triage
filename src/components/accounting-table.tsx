'use client'

import { useState } from 'react'
import { ShieldCheck, Wallet } from 'lucide-react'
import { PaymentForm, type PaymentEntity } from '@/components/payment-form'
import { PdfFrame } from '@/components/pdf-peek'
import { formatDate } from '@/components/badges'
import { BTN, URGENCY_TONE, entityColor, urgencyWithin } from '@/lib/theme'
import { TURN_TONE, type Turn } from '@/lib/whose-turn'
import { DuplicateWarning } from '@/components/duplicate-warning'
import type { NearMatch } from '@/server/near-duplicates'

export type AccountingBill = {
  id: string
  title: string
  vendorName: string | null
  invoiceNumber: string | null
  amount: string | null
  /** Unformatted, for the payment form's prefill. */
  amountRaw: string | null
  entityId: string | null
  entityCode: string | null
  /** The legal name, for the tooltip on the code badge. */
  companyName: string | null
  entityIndex: number
  dueDate: string | null
  receivedDate: string
  categoryName: string | null
  approvedBy: string | null
  approvedAt: string | null
  hasFile: boolean
  /** Set on the Paid tab. */
  payment: { paidOn: string; amount: string; method: string | null; reference: string | null } | null
  /** Set on the Denied tab: who refused it, when, and the note they had to leave. */
  refusal: { by: string | null; at: string | null; note: string | null } | null
  /** What the approver said when clearing it — often how to pay it. */
  approvalNote: string | null
  /** Whose turn it is now, named on the server. */
  turn: Turn
  /** Others that might be this same bill. Shown, never acted on. */
  duplicates: NearMatch[]
  /**
   * The other receipts behind one cheque.
   *
   * This screen never loaded them, which was the worse half of an oversight: the
   * approver's panel listed them and the accountant's row did not, so the person who
   * actually writes the cheque was the one person who could not see what the amount was
   * made of. A reimbursement for a trip is one bill and several receipts by design —
   * on this screen that looked like a bill with one receipt and a number to trust.
   */
  receipts: { id: string; name: string }[]
}

/**
 * The accountant's list: what may be paid, and what has been.
 *
 * Deliberately not the approver's table with a different button. The questions are
 * different — there, "should this be paid"; here, "has it been, and what did I send" —
 * so the row carries who approved it and when, which is the only reason the accountant
 * is allowed to act on it at all.
 */
export function AccountingTable({
  bills,
  mode,
  entities,
  canSettle,
}: {
  bills: AccountingBill[]
  mode: 'ready' | 'done'
  entities: PaymentEntity[]
  canSettle: boolean
}) {
  if (bills.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-line bg-surface/60 px-6 py-14 text-center">
        <h3 className="text-[15px] font-bold text-navy-900">
          {mode === 'ready' ? 'Nothing is approved and waiting to be paid.' : 'Nothing finished yet.'}
        </h3>
        <p className="mx-auto mt-1 max-w-sm text-[13px] text-muted">
          {mode === 'ready'
            ? 'A bill appears here the moment its approver clears it.'
            : 'What you paid and what an approver refused are both kept here, with the proof and the reason.'}
        </p>
      </div>
    )
  }

  return (
    <ul className="space-y-2">
      {bills.map((bill) => (
        <Row key={bill.id} bill={bill} mode={mode} entities={entities} canSettle={canSettle} />
      ))}
    </ul>
  )
}

function Row({
  bill,
  mode,
  entities,
  canSettle,
}: {
  bill: AccountingBill
  mode: 'ready' | 'done'
  entities: PaymentEntity[]
  canSettle: boolean
}) {
  const [open, setOpen] = useState(false)
  const [paying, setPaying] = useState(false)
  const level = urgencyWithin(bill.dueDate, 3)

  return (
    <li className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="grid gap-x-3 gap-y-1.5 px-3 py-3 md:grid-cols-[1.6fr_1fr_auto_auto_1fr_1fr] md:items-center">
        <span className="min-w-0">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="truncate text-left text-[14px] font-bold text-navy-900 hover:underline"
          >
            {bill.vendorName ?? bill.title}
          </button>
          {bill.categoryName && (
            <span className="block text-[12px] text-muted">{bill.categoryName}</span>
          )}
          {/*
            Under the name, on every tab, because "where is this now" is asked of a paid
            bill as often as of a waiting one — and on Ready to pay the answer is "you",
            which is worth saying to somebody who has thirty rows and no idea which are
            his.
          */}
          <span
            className={`mt-1 inline-block w-fit rounded-full px-2 py-0.5 text-[11px] font-bold ${TURN_TONE[bill.turn.tone]}`}
          >
            {bill.turn.label}
          </span>
        </span>

        <span className="flex items-center gap-2 md:block">
          <Tag>Invoice no.</Tag>
          <span className="font-mono text-[12.5px]">{bill.invoiceNumber ?? '—'}</span>
        </span>

        <span className="flex items-center gap-2 md:block md:text-right">
          <Tag>Amount</Tag>
          <span className="tabular text-[14px] font-bold text-navy-900">{bill.amount ?? '—'}</span>
        </span>

        <span className="flex items-center gap-2 md:block">
          <Tag>Company</Tag>
          {bill.entityCode && (
            <span
              // The code fits the column; the name is what people know it by.
              title={bill.companyName ?? bill.entityCode}
              className={`inline-block cursor-help rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${entityColor(
                bill.entityCode,
                bill.entityIndex,
              )}`}
            >
              {bill.entityCode}
            </span>
          )}
        </span>

        <span className="flex items-center gap-2 md:block">
          <Tag>{bill.payment ? 'Paid' : 'Due'}</Tag>
          {bill.payment ? (
            <span className="tabular text-[12.5px] text-muted">
              {formatDate(new Date(`${bill.payment.paidOn}T00:00:00Z`))}
            </span>
          ) : bill.dueDate ? (
            <span
              className={`inline-flex rounded-full px-2 py-0.5 text-[11.5px] font-semibold tabular ${URGENCY_TONE[level]}`}
            >
              {level === 'overdue' ? 'Overdue ' : ''}
              {formatDate(new Date(`${bill.dueDate}T00:00:00Z`))}
            </span>
          ) : (
            <span className="text-[12.5px] text-subtle">No due date</span>
          )}
        </span>

        <span className="flex items-center gap-2 md:block">
          <Tag>{bill.payment ? 'How' : 'Received'}</Tag>
          <span className="text-[12.5px] text-muted">
            {bill.payment
              ? [bill.payment.method, bill.payment.reference].filter(Boolean).join(' · ') || '—'
              : formatDate(new Date(bill.receivedDate))}
          </span>
        </span>
      </div>

      {/*
        Last stop before the money leaves. On the Paid tab it is a different sentence
        doing a different job — "you may have paid this already" about something that
        has gone out is how a refund gets asked for in time.
      */}
      {bill.duplicates.length > 0 && (
        <div className="px-3 pb-3">
          <DuplicateWarning matches={bill.duplicates} />
        </div>
      )}

      {/*
        Who approved it, on every row. It is the accountant's authority to pay and the
        first thing anyone asks about afterwards, so it is not behind a panel.
      */}
      {/*
        The approver's instruction, where the money is about to move.
        "Pay this with the Munar card" is the kind of thing that was said in a meeting
        and then lost: before this the note was discarded on approval, and the person
        paying had no way to know. It sits above the approval line because it is an
        instruction, not provenance.
      */}
      {mode === 'ready' && bill.approvalNote && (
        <p className="border-t border-line-soft bg-navy-50 px-3 py-2 text-[12.5px] text-navy-900">
          <span className="font-bold">From the approver:</span> {bill.approvalNote}
        </p>
      )}

      {/*
        Why not to pay it, in the approver's own words. A refusal without its reason is
        just an absence, which is what this list exists to replace.
      */}
      {bill.refusal && (
        <p className="border-t border-line-soft bg-danger-100 px-3 py-2 text-[12.5px] text-danger-700">
          <span className="font-bold">Do not pay.</span>{' '}
          {bill.refusal.by ? `${bill.refusal.by} refused this` : 'Refused'}
          {bill.refusal.at ? ` on ${formatDate(new Date(bill.refusal.at))}` : ''}
          {bill.refusal.note ? `: ${bill.refusal.note}` : '.'}
        </p>
      )}

      {/*
        ---- no bar of buttons under every bill -----------------------------
        There was one: Preview, Download, History, and the pay button, on its own strip
        under each row — four controls and a horizontal rule for every bill, so one and
        a half of them fitted on a screen. The vendor's name already opens the invoice,
        and Download and History are one click further in from there. Only the act this
        screen exists for stays on the row.

        Who approved it stays too, because that is the accountant's authority to pay and
        the first thing anybody asks afterwards — but as a line of text rather than a
        coloured band of its own.
      */}
      {(bill.approvedBy || (mode === 'ready' && canSettle)) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line-soft px-3 py-2">
          {bill.approvedBy && !bill.refusal && (
            <span className="flex items-center gap-1.5 text-[12px] text-ok-700">
              <ShieldCheck className="size-3.5 flex-none" aria-hidden />
              Approved by {bill.approvedBy}
              {bill.approvedAt ? ` on ${formatDate(new Date(bill.approvedAt))}` : ''}
            </span>
          )}
          <a href={`/history/${bill.id}`} className="text-[12px] text-subtle underline">
            History
          </a>

          {mode === 'ready' && canSettle && (
            <button
              type="button"
              onClick={() => setPaying((v) => !v)}
              className={`ml-auto ${paying ? BTN.secondary : BTN.done}`}
            >
              <Wallet className="size-3.5" aria-hidden />
              {paying ? 'Cancel' : 'Record the payment'}
            </button>
          )}
        </div>
      )}

      {paying && (
        <div className="border-t border-line-soft p-3">
          <PaymentForm
            entities={entities}
            bill={{
              documentId: bill.id,
              entityId: bill.entityId,
              entityCode: bill.entityCode,
              entityIndex: bill.entityIndex,
              payee: bill.vendorName,
              amount: bill.amountRaw,
            }}
            onCancel={() => setPaying(false)}
          />
        </div>
      )}

      {open && (
        <div className="space-y-3 border-t border-line-soft p-3">
          {/*
            What else is behind this amount, above the invoice rather than below it:
            somebody about to pay $1,351.91 for a trip needs to know there are three
            receipts before they read the first one, not after.
          */}
          {bill.receipts.length > 0 && (
            <div className="rounded-lg border border-line bg-canvas px-3 py-2">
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
          <PdfFrame id={bill.id} title={bill.title} hasFile={bill.hasFile} />
        </div>
      )}
    </li>
  )
}

function Tag({ children }: { children: React.ReactNode }) {
  return (
    <span className="w-24 shrink-0 text-[11px] font-bold uppercase tracking-wide text-subtle md:hidden">
      {children}
    </span>
  )
}
