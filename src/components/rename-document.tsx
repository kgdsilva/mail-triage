'use client'

import { useState } from 'react'
import { Check, Pencil, X } from 'lucide-react'
import { renameDocument } from '@/server/actions/documents'

/**
 * The filed name, editable where the document is.
 *
 * The reader proposes one from the convention and writes it in when it has read the
 * document. Until it has — and it only reads when somebody asks it to — the name field
 * is empty, which is what puts a document in "Not filed" and what kept it there: there
 * was no way to write the name by hand from any screen.
 *
 * A pencil rather than a permanently open field, because almost every row already has
 * the right name and a row of editable boxes reads as a form to fill in.
 */
export function RenameDocument({
  documentId,
  current,
  /** What the convention would produce, where enough is known to produce it. */
  suggestion,
}: {
  documentId: string
  current: string | null
  suggestion?: string | null
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState(current ?? suggestion ?? '')
  const [saved, setSaved] = useState(current)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setBusy(true)
    setError(null)
    const res = await renameDocument(documentId, value)
    setBusy(false)
    if (!res.ok) {
      setError(res.error ?? 'That did not save.')
      return
    }
    setSaved(res.name ?? value)
    setValue(res.name ?? value)
    setOpen(false)
  }

  if (!open) {
    return (
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <span className={`truncate font-mono text-[12px] ${saved ? 'text-navy-700' : 'text-subtle'}`}>
          {saved ?? 'Not named yet'}
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={saved ? `Rename ${saved}` : 'Give this a filed name'}
          title={saved ? 'Rename' : 'Give this a filed name'}
          className="flex-none rounded p-0.5 text-subtle hover:bg-navy-50 hover:text-navy-700"
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
      </span>
    )
  }

  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save()
          if (e.key === 'Escape') setOpen(false)
        }}
        autoFocus
        spellCheck={false}
        placeholder="MMT_12-08-26_Bill_174.27"
        aria-label="Filed name"
        className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1 font-mono text-[12px] outline-none focus:border-navy-500"
      />
      <button
        type="button"
        onClick={() => void save()}
        disabled={busy || !value.trim()}
        aria-label="Save the name"
        className="flex-none rounded-lg bg-navy-700 p-1 text-white disabled:opacity-40"
      >
        <Check className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => {
          setValue(saved ?? suggestion ?? '')
          setError(null)
          setOpen(false)
        }}
        aria-label="Cancel"
        className="flex-none rounded-lg border border-line p-1 text-muted"
      >
        <X className="size-3.5" aria-hidden />
      </button>
      {/* The extension is kept from the stored file, so saying so saves a surprise. */}
      <span className="w-full text-[11px] text-subtle">
        {error ? (
          <span className="font-semibold text-danger-700" role="alert">
            {error}
          </span>
        ) : (
          'The extension is kept from the file itself.'
        )}
      </span>
    </span>
  )
}
