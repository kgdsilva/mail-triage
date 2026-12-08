'use client'

import { useState, useTransition } from 'react'
import { ArrowRightLeft, Ban, Check, FolderInput, Hand, Loader2, Reply, Wallet } from 'lucide-react'
import { answerHandover } from '@/server/actions/to-decide'
import {
  claimDocument,
  handOffDocument,
  resolveDocument,
  undoAction,
} from '@/server/actions/documents'
import { DueBadge } from '@/components/badges'
import { RenameDocument } from '@/components/rename-document'
import { PaymentForm, type PaymentEntity } from '@/components/payment-form'
import { PdfFrame, PeekToggle } from '@/components/pdf-peek'
import {
  ACTION_KINDS,
  BTN,
  CARD,
  documentTypeIcon,
  documentTypeTone,
  entityAccent,
  entityColor,
} from '@/lib/theme'

export type CardDoc = {
  id: string
  title: string
  summaryNote: string | null
  amount: string | null
  dueDate: string | null
  actionKind: string | null
  entityId: string | null
  entityCode: string | null
  entityIndex: number
  typeCode: string | null
  vendorName: string | null
  typeLabel: string | null
  /** Who owns it right now, or null when it is routed to nobody. */
  assigneeName: string | null
  /** Set when an approver refused it or asked a question, with what they said. */
  approval: { status: 'DENIED' | 'NEEDS_REVIEW'; note: string | null; by: string | null } | null
  /** Who handed this to you, and what they asked. Null unless it was handed to you. */
  handedBy: string | null
  handNote: string | null
  /** Who answered the question on it, and what they said. Shown to everybody. */
  answeredBy: string | null
  answerNote: string | null
  mine: boolean
  /** A historical row can exist before its PDF is attached; an iframe would 404. */
  hasFile: boolean
  /**
   * The filed name, when it has one.
   *
   * Null is what puts a document in "Not filed", and this board is where somebody is
   * working when they meet one — so the pencil belongs here as well as on Review. It
   * was on Review only, which meant the screen you were on could not finish the thing
   * it was showing you.
   */
  finalFilename: string | null
}

/**
 * One item on the board, with everything a person actually does when they look at it.
 *
 * There are four answers to "what do I do with this?", and until now the card offered
 * two. You can pay it and record the proof, hand it to whoever does the next step,
 * finish it, or find that it needed nothing — a solicitation, or something real that
 * only wanted filing. That last pair was the gap: the only place to say "this is spam"
 * was the triage screen, so the person the document was routed *to* could not say it.
 *
 * Money sits large on the right because it is what the person paying is looking for.
 * The company is the loudest signal — a coloured edge and a tag — because that is the
 * first question anyone asks of a piece of mail. What it wants from you, and whose it
 * is, are quiet pills beside the name: one queue mixes paying, confirming and reading,
 * and splitting that into three lists made a short queue look like three chores.
 */
export function DocumentCard({
  doc,
  people,
  entities,
  canDecide,
}: {
  doc: CardDoc
  people: { id: string; label: string }[]
  entities: PaymentEntity[]
  /** False for a VIEWER, who reads the board and changes nothing on it. */
  canDecide: boolean
}) {
  const [handingOff, setHandingOff] = useState(false)
  const [closing, setClosing] = useState(false)
  const [handOffError, setHandOffError] = useState<string | null>(null)
  const [handedOff, setHandedOff] = useState<string | null>(null)
  const [, startHandOff] = useTransition()
  const [paying, setPaying] = useState(false)
  const [open, setOpen] = useState(false)
  const Icon = documentTypeIcon(doc.typeCode)
  const ask = doc.actionKind ? ACTION_KINDS[doc.actionKind as keyof typeof ACTION_KINDS] : null

  return (
    <div className={`${CARD} relative overflow-hidden p-4 pl-5`}>
      <span
        className={`absolute inset-y-0 left-0 w-1.5 ${doc.entityCode ? entityAccent(doc.entityCode, doc.entityIndex) : 'bg-line'}`}
        aria-hidden
      />

      <div className="flex gap-3.5">
        <span
          className={`grid size-10 flex-none place-items-center rounded-[10px] ${documentTypeTone(doc.typeCode)}`}
          aria-hidden
        >
          <Icon className="size-5" strokeWidth={1.9} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {doc.entityCode && (
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold tracking-wider ${entityColor(doc.entityCode, doc.entityIndex)}`}
              >
                {doc.entityCode}
              </span>
            )}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="truncate text-left text-[15px] font-bold text-navy-900 hover:underline"
            >
              {doc.vendorName ?? doc.title}
            </button>
            {/* Only when it has no filed name: a card whose name is already right does
                not need an editor sitting on it. */}
            {!doc.finalFilename && (
              <RenameDocument documentId={doc.id} current={null} />
            )}
            {ask && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full pl-1.5 pr-2 py-0.5 text-[11px] font-semibold ${ask.tone}`}
              >
                <span className={`size-1.5 rounded-full ${ask.dot}`} aria-hidden />
                {ask.label}
              </span>
            )}
            {/*
              Whose it is, on a shared board. "Nobody yet" is the important one: an
              action item routed to no one is what everybody assumes somebody else has.
            */}
            {doc.assigneeName ? (
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  doc.mine ? 'bg-navy-100 text-navy-900' : 'bg-line-soft text-muted'
                }`}
              >
                {doc.mine ? 'You' : doc.assigneeName}
              </span>
            ) : (
              <span className="rounded-full bg-gold-100 px-2 py-0.5 text-[11px] font-bold text-gold-800">
                Nobody yet
              </span>
            )}
            {doc.typeLabel && (
              <span className="text-[12.5px] font-medium text-subtle">{doc.typeLabel}</span>
            )}
          </div>

          {/*
            What the approver said, above the summary and impossible to miss.
            A bill comes back here precisely because somebody wrote a sentence about it,
            and a card that showed the filename but not the sentence would send the
            reader hunting for the reason the item is in front of them.
          */}
          {doc.approval && (
            <p className="mt-1.5 rounded-lg bg-gold-100/70 px-2.5 py-1.5 text-[12.5px] text-gold-800">
              <span className="font-bold">
                {doc.approval.status === 'DENIED' ? 'Denied' : 'Sent back for review'}
                {doc.approval.by ? ` by ${doc.approval.by}` : ''}
              </span>
              {doc.approval.note ? ` — ${doc.approval.note}` : ''}
            </p>
          )}

          {/*
            The question somebody handed this over with.
            It was in the database and on no screen the receiver could open: the card
            showed a filename and the reader had no idea why it was in front of them.
            Above the summary, because the summary is what the document says and this is
            what a person asked.
          */}
          {doc.handedBy && (
            <p className="mt-1.5 rounded-lg bg-navy-50 px-2.5 py-1.5 text-[12.5px] text-navy-900">
              <span className="font-bold">{doc.handedBy} passed this to you</span>
              {doc.handNote ? `: ${doc.handNote}` : '.'}
            </p>
          )}

          {/*
            The reply box, under whichever question arrived.
            It used to hang off `handedBy`, which is set only by a handoff — and an
            approver's question is not a handoff: sending a bill back records
            `needs_review`, not `routed`. So the one question people actually ask all day
            arrived on this board with no way to answer it, and the only route back was
            "Hand off", which reads as delegating rather than replying.

            Answering is not one of the board's four verbs. The permission is not a role
            either: it is holding the document, which is what answerHandover checks — so
            the box shows when this is yours and something on it is waiting on an answer.
          */}
          {doc.mine && (doc.handedBy || doc.approval?.status === 'NEEDS_REVIEW') && (
            <div className="mt-1.5">
              <AnswerBox documentId={doc.id} />
            </div>
          )}

          {/* The reply, which is the thing the person who asked came back for. */}
          {doc.answeredBy && (
            <p className="mt-1.5 rounded-lg bg-ok-100 px-2.5 py-1.5 text-[12.5px] text-ok-700">
              <span className="font-bold">{doc.answeredBy} answered</span>
              {doc.answerNote ? `: ${doc.answerNote}` : '.'}
            </p>
          )}

          {doc.summaryNote && (
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{doc.summaryNote}</p>
          )}

          {canDecide && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              {/*
                Paying is first and green for a bill, because on a bill it is the answer;
                for anything else the answer is "done", so that takes the green instead.
                Two green buttons on one card would make neither of them mean anything.
              */}
              {doc.actionKind === 'PAY' ? (
                <button
                  type="button"
                  onClick={() => setPaying((v) => !v)}
                  className={paying ? BTN.secondary : BTN.done}
                >
                  <Wallet className="size-3.5" aria-hidden />
                  {paying ? 'Cancel' : 'Mark paid'}
                </button>
              ) : (
                <form action={resolveDocument.bind(null, doc.id)}>
                  <button className={BTN.done}>
                    <Check className="size-3.5" aria-hidden />
                    Mark done
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => setHandingOff((v) => !v)}
                className={BTN.secondary}
              >
                <ArrowRightLeft className="size-3.5" aria-hidden />
                {handingOff ? 'Cancel' : 'Hand off'}
              </button>

              {!doc.assigneeName && (
                <form action={claimDocument.bind(null, doc.id)}>
                  <button className={BTN.secondary}>
                    <Hand className="size-3.5" aria-hidden />
                    I&rsquo;ll take it
                  </button>
                </form>
              )}

              {/*
                ---- the three rare answers, behind one word ------------------
                The card offered six: mark paid, hand off, I'll take it, done with no
                payment, just filing, spam. Three of them are the common day and three
                are exceptions — a bill settled somewhere else, a notice that only wanted
                filing, a solicitation — and six controls of equal weight made the reader
                choose between all six every time.

                They are not hidden, they are one click in, behind a word that says what
                they have in common: nothing is owed and nobody has to do anything.
              */}
              <button
                type="button"
                onClick={() => setClosing((v) => !v)}
                aria-expanded={closing}
                className="ml-auto text-[12px] font-semibold text-subtle underline transition-colors hover:text-navy-700"
              >
                {closing ? 'Never mind' : 'Nothing to pay?'}
              </button>
            </div>
          )}

          {canDecide && closing && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-canvas px-2.5 py-2">
              {doc.actionKind === 'PAY' && (
                <form action={resolveDocument.bind(null, doc.id)}>
                  <button className={BTN.quiet} title="Finish it without recording a payment">
                    <Check className="size-3.5" aria-hidden />
                    Done, no payment
                  </button>
                </form>
              )}
              <form action={undoAction.bind(null, doc.id, 'ARCHIVE')}>
                <button className={BTN.quiet} title="Real, but nothing to do — just file it">
                  <FolderInput className="size-3.5" aria-hidden />
                  Just filing
                </button>
              </form>
              <form action={undoAction.bind(null, doc.id, 'SPAM')}>
                <button className={BTN.danger} title="A solicitation dressed up as a notice">
                  <Ban className="size-3.5" aria-hidden />
                  Spam
                </button>
              </form>
            </div>
          )}
        </div>

        <div className="flex flex-none items-start gap-2">
          <div className="flex flex-col items-end gap-1.5 text-right">
            {doc.amount && (
              <span className="display tabular text-[22px] font-extrabold tracking-tight text-navy-900">
                ${doc.amount}
              </span>
            )}
            {/* No due date is simply absent here — a dash would dangle under the amount. */}
            {doc.dueDate && <DueBadge date={doc.dueDate} />}
          </div>

          <PeekToggle open={open} onToggle={() => setOpen((v) => !v)} />
        </div>
      </div>

      {open && (
        <div className="mt-3.5 border-t border-line-soft pt-3.5">
          <PdfFrame id={doc.id} title={doc.title} hasFile={doc.hasFile} />
        </div>
      )}

      {paying && (
        <div className="mt-3.5 border-t border-line-soft pt-3.5">
          <PaymentForm
            entities={entities}
            bill={{
              documentId: doc.id,
              entityId: doc.entityId,
              entityCode: doc.entityCode,
              entityIndex: doc.entityIndex,
              payee: doc.vendorName,
              amount: doc.amount,
            }}
            onCancel={() => setPaying(false)}
          />
        </div>
      )}

      {handingOff && (
        <form
          /*
           * Submitted by hand so the refusal can be read.
           *
           * As a plain form action a thrown error took the whole screen — Next's error
           * boundary, the half-filled fields gone, and a crash where "choose who this
           * goes to" belonged. The action returns its answer now, and this shows it
           * where the person is already looking.
           */
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            setHandOffError(null)
            startHandOff(async () => {
              const result = await handOffDocument(doc.id, data)
              if (!result.ok) {
                setHandOffError(result.error ?? 'That did not go through.')
                return
              }
              setHandedOff(result.went ?? 'Handed on.')
              setHandingOff(false)
            })
          }}
          className="mt-3.5 flex flex-wrap items-center gap-2 border-t border-line-soft pt-3.5"
        >
          <span className="text-[12.5px] text-muted">To</span>
          <select name="toUserId" required className={SELECT}>
            <option value="">Choose…</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <span className="text-[12.5px] text-muted">to</span>
          <select name="actionKind" defaultValue="PAY" className={SELECT}>
            <option value="PAY">pay</option>
            <option value="CONFIRM">confirm</option>
            <option value="REVIEW">review</option>
          </select>
          {/* Required, and asked as a question — the server refuses a blank one, and a
              field that says "optional" is how it came to be blank every time. */}
          <input
            name="note"
            required
            minLength={3}
            placeholder="What do you need from them?"
            className="min-w-32 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12.5px] outline-none transition-colors placeholder:text-subtle focus:border-navy-500"
          />
          <button className={BTN.secondary}>Send</button>
          {handOffError && (
            <p className="w-full text-[12px] font-semibold text-danger-700">{handOffError}</p>
          )}
        </form>
      )}

      {handedOff && (
        <p className="mt-3 rounded-lg bg-ok-100 px-2.5 py-1.5 text-[12.5px] font-semibold text-ok-700">
          {handedOff}
        </p>
      )}
    </div>
  )
}

const SELECT =
  'rounded-lg border border-line bg-surface px-2 py-1.5 text-[12.5px] text-ink outline-none transition-colors focus:border-navy-500'

/**
 * Writing the answer back, on the card the question arrived on.
 *
 * Collapsed until asked for, because most cards on this board were never handed over by
 * anybody and a permanently open text box on each one reads as work outstanding.
 */
function AnswerBox({ documentId }: { documentId: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (said) {
    return <p className="mt-1.5 text-[12px] font-semibold text-ok-700">{said}</p>
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-navy-700 underline"
      >
        <Reply className="size-3.5" aria-hidden />
        Answer
      </button>
    )
  }

  return (
    <div className="mt-2">
      <div className="flex items-start gap-2">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          autoFocus
          placeholder="Your answer — it stays on the document, where whoever asked will read it."
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-navy-900 placeholder:text-subtle focus:border-navy-500 focus:outline-none"
        />
        <button
          type="button"
          disabled={pending || !text.trim()}
          onClick={() => {
            setError(null)
            start(async () => {
              const result = await answerHandover(documentId, text)
              if (!result.ok) setError(result.error ?? 'That did not save.')
              else setSaid(result.went ?? 'Answer saved.')
            })
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-navy-700 px-3 py-1.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-navy-900 disabled:opacity-40"
        >
          {pending && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          Send
        </button>
      </div>
      {error && <p className="mt-1 text-[12px] font-semibold text-danger-700">{error}</p>}
    </div>
  )
}
