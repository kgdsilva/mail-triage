'use client'

import { Search, Trash2, X } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState, useTransition } from 'react'
import { BTN } from '@/lib/theme'

type Option = { id: string; label: string }

/**
 * Filter state lives in the URL rather than component state, so any view can be
 * bookmarked or shared, and the CSV export can reuse the same query string verbatim.
 */
export function LogFilters({
  entities,
  types,
  vendors,
  categories,
  total,
  level,
  separateLabel,
}: {
  entities: Option[]
  types: Option[]
  vendors: Option[]
  categories: Option[]
  total: number
  /**
   * What to call the tab holding the companies kept in their own view, or null when no
   * company is set that way.
   *
   * It used to be the hardcoded string "Ops Perfection". That is one workspace's answer
   * printed into the app: the personal workspace has no such company, so the tab was a
   * promise of a view that could never contain anything, and if the company were ever
   * renamed the tab would still say the old name.
   */
  separateLabel: string | null
  /**
   * Which drill-down level is on screen. Entity and type are the navigation now, so
   * their chips are gone; decision and status only make sense once a list exists to
   * refine.
   */
  level: 1 | 2 | 3
}) {
  const router = useRouter()
  const sp = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [q, setQ] = useState(sp.get('q') ?? '')

  function apply(mutate: (next: URLSearchParams) => void) {
    const next = new URLSearchParams(sp)
    mutate(next)
    next.delete('page')
    startTransition(() => router.push(`/log?${next.toString()}`))
  }

  const selected = (key: string) =>
    new Set(sp.getAll(key).flatMap((v) => v.split(',')).filter(Boolean))

  function toggle(key: string, value: string) {
    apply((next) => {
      const set = selected(key)
      if (set.has(value)) set.delete(value)
      else set.add(value)
      next.delete(key)
      if (set.size) next.set(key, [...set].join(','))
    })
  }

  const view = sp.get('view') ?? 'main'
  // Entity and type are the drill-down's position, not filters. Counting them here made
  // "Clear 2 filters" sit beside a breadcrumb offering the same journey back, and
  // clearing dropped you to the top level rather than refining what you were looking at.
  const activeCount =
    selected('status').size +
    selected('disposition').size +
    selected('approval').size +
    (sp.get('paid') ? 1 : 0) +
    (sp.get('q') ? 1 : 0)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            apply((next) => (q ? next.set('q', q) : next.delete('q')))
          }}
          className="flex-1 min-w-[240px]"
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-subtle"
              aria-hidden
            />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search filenames, notes, vendors…"
              className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-subtle focus:border-navy-500"
            />
          </div>
        </form>

        {/* Segregated entities sit in their own tab. A display split, never a permission —
            "All" is always available to everyone. With no such company there is nothing
            to split, so the two tabs that remain would both mean "everything". */}
        {separateLabel && (
          <div className="flex overflow-hidden rounded-lg border border-line bg-surface text-[13px]">
            {(['main', 'segregated', 'all'] as const).map((v) => (
              <button
                key={v}
                onClick={() => apply((next) => next.set('view', v))}
                className={`px-3 py-2 font-semibold transition-colors ${
                  view === v
                    ? 'bg-navy-700 text-white'
                    : 'text-muted hover:bg-navy-50 hover:text-navy-700 active:bg-navy-100'
                }`}
              >
                {v === 'main' ? 'Main' : v === 'segregated' ? separateLabel : 'All'}
              </button>
            ))}
          </div>
        )}

        <a
          href={`/api/export?${sp.toString()}`}
          className="rounded-lg border border-line bg-surface px-3 py-2 text-[13px] font-semibold text-navy-700 transition-colors hover:border-navy-500 hover:bg-navy-50 active:bg-navy-100"
        >
          Export CSV
        </a>
      </div>

      <div className="flex flex-col gap-2 rounded-xl border border-line bg-surface px-4 py-3 text-xs shadow-[0_1px_2px_rgba(18,40,74,0.05)]">
        {level === 3 && (
        <>
        {/*
          Vendor, category and a money range — the three questions the archive could not
          answer. "Everything we have ever paid JumpCloud" and "every invoice over a
          thousand dollars" were both unanswerable, and they are what somebody actually
          comes here to ask.
        */}
        {categories.length > 0 && (
          <FilterGroup
            label="Category"
            options={categories}
            selected={selected('category')}
            onToggle={(v) => toggle('category', v)}
          />
        )}

        {vendors.length > 0 && (
          <label className="flex flex-wrap items-center gap-2">
            <span className="w-20 shrink-0 font-semibold uppercase tracking-wide text-subtle">
              Vendor
            </span>
            <select
              value={[...selected('vendor')][0] ?? ''}
              onChange={(e) =>
                apply((next) => {
                  next.delete('vendor')
                  if (e.target.value) next.set('vendor', e.target.value)
                })
              }
              className="rounded-lg border border-line bg-surface px-2 py-1 text-[12px] outline-none focus:border-navy-500"
            >
              <option value="">Any vendor</option>
              {vendors.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-20 shrink-0 font-semibold uppercase tracking-wide text-subtle">
            Amount
          </span>
          <MoneyBox label="min" value={sp.get('min') ?? ''} onApply={apply} />
          <span className="text-subtle">to</span>
          <MoneyBox label="max" value={sp.get('max') ?? ''} onApply={apply} />
        </div>

        <FilterGroup
          label="Decision"
          options={[
            { id: 'UNREVIEWED', label: 'Unreviewed' },
            { id: 'ACTION', label: 'Action' },
            { id: 'ARCHIVE', label: 'Archived' },
          ]}
          selected={selected('disposition')}
          onToggle={(v) => toggle('disposition', v)}
        />
        <FilterGroup
          label="Status"
          options={[
            { id: 'WAITING', label: 'Waiting' },
            { id: 'IN_PROGRESS', label: 'In progress' },
            { id: 'DONE', label: 'Done' },
          ]}
          selected={selected('status')}
          onToggle={(v) => toggle('status', v)}
        />

        {/*
          Approval and payment. These two used to be tabs on the accountant's and the
          approver's screens, which meant that "what did we refuse last year" could only
          be asked by someone holding that role, standing on that page. They are facts
          about the document, so they are questions the log should answer.
        */}
        <FilterGroup
          label="Approval"
          options={[
            { id: 'PENDING', label: 'To approve' },
            { id: 'APPROVED', label: 'Approved' },
            { id: 'DENIED', label: 'Refused' },
            { id: 'NEEDS_REVIEW', label: 'Sent back' },
            { id: 'none', label: 'Not a bill' },
          ]}
          selected={selected('approval')}
          onToggle={(v) => toggle('approval', v)}
        />
        <FilterGroup
          label="Payment"
          options={[
            { id: 'yes', label: 'Paid' },
            { id: 'no', label: 'Still owed' },
          ]}
          selected={selected('paid')}
          // Paid and still owed cannot both be true, so picking one replaces the other
          // instead of adding to it.
          onToggle={(v) =>
            apply((next) => {
              if (selected('paid').has(v)) next.delete('paid')
              else next.set('paid', v)
            })
          }
        />
        </>
        )}

        <div className="mt-0.5 flex items-center gap-3 border-t border-line-soft pt-2.5">
          {activeCount > 0 && (
            <button
              onClick={() =>
                startTransition(() => {
                  // Keeps where you are, drops only what refines it.
                  const next = new URLSearchParams(sp)
                  next.delete('status')
                  next.delete('disposition')
                  next.delete('approval')
                  next.delete('paid')
                  next.delete('q')
                  next.delete('from')
                  next.delete('to')
                  next.delete('page')
                  router.push(next.toString() ? `/log?${next}` : '/log')
                })
              }
              className={BTN.quiet}
            >
              <X className="size-3" aria-hidden />
              Clear {activeCount} filter{activeCount === 1 ? '' : 's'}
            </button>
          )}
          <a href="/log?deleted=1" className={BTN.quiet}>
            <Trash2 className="size-3" aria-hidden />
            Removed documents
          </a>
          <span className="ml-auto tabular text-muted">
            {pending
              ? 'Filtering…'
              : `${total.toLocaleString()} document${total === 1 ? '' : 's'}`}
          </span>
        </div>
      </div>
    </div>
  )
}

function FilterGroup({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string
  options: Option[]
  selected: Set<string>
  onToggle: (value: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-16 flex-none text-[10.5px] font-semibold uppercase tracking-[0.07em] text-subtle">
        {label}
      </span>
      {options.map((o) => (
        <button
          key={o.id}
          onClick={() => onToggle(o.id)}
          className={`rounded-full border px-2.5 py-1 font-semibold transition-colors ${
            selected.has(o.id)
              ? 'border-navy-700 bg-navy-700 text-white active:bg-navy-900'
              : 'border-line text-muted hover:border-navy-500 hover:bg-navy-50 hover:text-navy-700 active:bg-navy-100'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * One end of the money range.
 *
 * Committed on blur or Enter rather than on every keystroke: typing "1500" would
 * otherwise run four searches, three of them for amounts nobody asked about.
 */
function MoneyBox({
  label,
  value,
  onApply,
}: {
  label: string
  value: string
  onApply: (mutate: (next: URLSearchParams) => void) => void
}) {
  const [draft, setDraft] = useState(value)

  function commit() {
    if (draft === value) return
    onApply((next) => {
      if (draft.trim()) next.set(label, draft.trim())
      else next.delete(label)
    })
  }

  return (
    <span className="inline-flex items-center rounded-lg border border-line bg-surface px-2 py-1">
      <span className="text-subtle">$</span>
      <input
        value={draft}
        inputMode="decimal"
        placeholder={label === 'min' ? '0' : 'any'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
        className="tabular w-16 bg-transparent px-1 text-[12px] outline-none"
        aria-label={`${label === 'min' ? 'Minimum' : 'Maximum'} amount`}
      />
    </span>
  )
}
