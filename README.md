# Mail Triage & Action Tracking Platform

Replaces a manual mail-triage workflow (spreadsheets + Google Drive + Box + Apps
Scripts) with a real multi-user web app. Scanned physical mail is classified by legal
entity, filtered so only items needing a human decision reach a queue, renamed, filed,
and recorded in a permanent master log.

Built for the CoLAB Lending Franchise group, architected to onboard unrelated company
groups later with different entity codes and folder structures.

## Status

**Phase 1 complete.** Batch upload into our own storage, a keyboard-driven classify
screen with an in-app PDF viewer and live action-filter suggestions, the master log with
filter/search/CSV export, and admin for entities, document types, vendors and autopay
rules.

**Authentication is wired** (Google via Auth.js v5). It needs a Google OAuth client
before anyone can sign in — see "Google sign-in" below.

Roadmap: 1.5 historical import · 2 role-scoped queues · 3 Drive/Box sync · 4 AI-assisted
classification · 5 pattern detection.

**Not built yet, and worth knowing:** nothing sends email. The `notification` table and
`notifiedAt` column exist and nothing writes to them, so a document routed to someone is
only discovered by opening the app.

## Importing the history

`Mail → Import the history` is the Phase 1.5 screen: the months that were processed by
hand, brought in from the master spreadsheet, then matched up with their PDFs.

Two steps, deliberately separate. The spreadsheet is the record of what happened and can
be imported, checked and imported again; the PDFs are hundreds of megabytes that arrive
over several sittings. Coupling them would mean neither could be done alone.

**The spreadsheet.** Export as CSV (UTF-8), one header row, review dates as `YYYY-MM-DD`.
Dropping it in produces a preview and writes nothing: how many documents would be
created, which months, and every correction and unresolved row it found. Re-importing the
same file updates the rows it already created rather than duplicating them, so a
corrected export can simply be dropped in again. Attached PDFs are never touched by a
re-import.

A row whose company code matches no entity is **held, not dropped** — it cannot become a
document, and inventing the company would attach real mail to something that does not
exist here. It stays in the report until the cause is fixed.

**The PDFs.** Unzip the Box download first and drag whole folders in; the browser walks
the subfolders. Each file is matched to its row by the final filename with the extension
stripped. A file matching no row is stored and given an unclassified row of its own, so
it lands on Review asking to be identified — ambiguity resolves to action, never to a
silent archive, and an unrecognised PDF is the likeliest candidate for a document that
quietly never existed here.

The spreadsheet's Box link is kept on each row and shown as "folder in Box". It is a
folder link rather than a file link — 338 rows shared 21 links, one across a hundred and
four cheques — so it opens the right place and is not an identifier for the document.

**What is left.** Two numbers at the bottom of the screen, counted from the data rather
than remembered from the run: rows still waiting for a PDF, and files with no row. The
import is finished when both are zero.

Documents from a historical batch are excluded from the AI reader, since they were
decided months ago and asking the model to read them again would spend several hundred
calls to re-derive what the spreadsheet already says.

## Workspaces

A workspace is a `CompanyGroup` — the tenant boundary the schema has had from the start.
There are two: **Megan's Companies** (CoLAB and its entities) and **Megan's Personal
Items** (MGP, LBP, HSH, LBC — provisional codes, and LBC's name still to be confirmed).

They are two groups rather than two labels inside one because they share a person and
nothing else: separate entities, separate document types, separate folder trees,
separate autopay lists, separate logs. That is also what stops a household water bill
ever reaching a business log — by construction, not by filtering.

The active workspace lives in a cookie, which makes it a per-browser preference rather
than a fact about the person. It is therefore untrusted input, and
`resolveMembership` only honours it when an active membership backs it up; with no
cookie, or one naming a workspace someone was just removed from, it falls back to the
oldest membership. Every query in the app already scopes on `session.companyGroupId`, so
nothing else had to change.

Membership does not carry across. Only an OWNER of the businesses workspace was given
the personal one, deliberately: the operators who triage CoLAB's mail have no reason to
see a household bill, and access is granted by adding someone under Settings.

## The top bar

Two named menus and two plain links, not seven bare words. "Bills", "Checks", "Review"
and "Master log" could each plausibly be where you go to find a document, and a flat tab
bar has nowhere to put the sentence that would say otherwise — which is the actual reason
for grouping. **Money** is what moves, **Mail** is what arrives, and every item carries
its own one-line explanation inside the menu.

A badge inside a closed menu is a badge nobody sees, so Review's count also surfaces on
the Mail group. Items are filtered by role before the groups are built, so a MEMBER never
gets an empty menu — and a group holding one item renders as a plain link rather than a
dropdown with a single choice.

The menus were native `<details>` elements, which close only by pressing the same summary
a second time — so pressing away left one hanging, pressing another gave you two, and
choosing a destination left the menu covering the page it had just sent you to. They are
controlled now, through `useDismiss` in `src/components/use-dismiss.ts`: press anywhere
else or press Escape to close, opening one closes any other (the workspace switcher
included — "a popover is open" is a fact about the page, not about one component), and
navigation closes the menu it came from, including on back and forward. Hovering switches
menus only while one is already open: sliding across an engaged bar should follow you,
and hovering a quiet one should not throw a panel over what you are reading.

## This group's confirmed data is a migration, not a script

`20260909003000_colab_confirmed_data` carries MM's corrected legal name, the eleven
entity aliases, the seven confirmed autopay arrangements and the vendors they hang off.

Data in a migration is not the default and needs the reason stated: the build runs
migrations and not the seed, and nobody with a database credential is reliably at a
keyboard when a deploy happens. Left as console scripts, these sat unapplied in
production — and an empty autopay list has exactly one consequence, which is that every
bill already paid automatically gets escalated for a human decision. The whole point of
the list is to stop that.

Every statement is guarded on the company group's slug, so a group onboarded later never
receives CoLAB's vendors or rules, and every insert is guarded on the row already
existing, so it is a no-op on a database where the scripts were run by hand.

The one case it does not cover: migrations run *before* the seed, so rebuilding this
database from scratch leaves no group for the rules to attach to. `docs/` keeps the
scripts for that.

## One-off scripts

`docs/` holds what should not run automatically. Each is idempotent and each was run
against a local database before being handed over.

- `seed-autopay-rules.sql`, `fix-production-entities.sql` — the manual equivalents of
  the migration above, for a from-scratch rebuild or a re-apply without a deploy.
- `reset-documents.sql` — clears the test documents so the real log starts empty.
  Destructive, and deliberately not a migration: for use once, before go-live. After
  that, removing a document is the Remove button, which is a soft delete.

## Google sign-in

Access is **allowlist-based**. Signing in with Google proves identity; it does not grant
access. Only an email an admin has added under Settings > Members can get in — everyone
else is turned away even though their Google login succeeded. Revoking a member takes
effect on their next request, not when their session expires.

Set up a client in Google Cloud Console (APIs & Services > Credentials > OAuth client ID,
type "Web application") with these **Authorized redirect URIs**:

| Environment | Redirect URI |
|---|---|
| Local | `http://localhost:3000/api/auth/callback/google` |
| Production | `https://<your-domain>/api/auth/callback/google` |

Then fill `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` in `.env`. The variable names are not
arbitrary — Auth.js v5 discovers the provider by them.

## Migrations

Prisma cannot represent the CHECK constraints, the generated `search_vector` column, the
partial index or the trigram indexes in `prisma/sql/invariants.sql`. It therefore reads
them as drift and **generates `DROP INDEX` statements for them on every migration diff**.

So: always generate with `--create-only`, read the SQL, and delete any statement touching
those objects before applying.

```bash
npx prisma migrate dev --name your_change --create-only
$EDITOR prisma/migrations/*_your_change/migration.sql   # remove drift statements
npx prisma migrate deploy
npm run db:repair                                        # re-create anything lost
```

`npm run db:repair` is idempotent and safe to run at any time.

## Screens

- `/upload` — drop a batch. Filenames are parsed for an entity hint and a date, and a
  content hash links re-uploads of the same scan to the original instead of silently
  duplicating it.
- `/classify` — the queue. PDF on the left, form on the right, ⌘↵ to save and advance.
  The action filter's suggestion appears with its reasoning; ambiguous cases are
  highlighted and always default to action.
- `/log` — the master log. Filters live in the URL, so any view is a shareable link and
  the CSV export reuses the same query string.
- `/import` — the historical spreadsheet and the PDFs that belong to it, with the
  reconciliation that says what is still unaccounted for.
- `/settings` — entities, document types, vendors, autopay rules.

## Stack

Next.js 15 (App Router, TypeScript) · PostgreSQL 16 · Prisma 7 · Auth.js · Tailwind.
Object storage is S3-compatible (Cloudflare R2 in production, local disk in dev).

**The platform is the source of truth for documents, not Box.** Box is an optional
outbound mirror for external stakeholders (accountant, insurance broker) in Phase 3.

## Local setup

Requires Node 20+ and PostgreSQL 16.

Clone somewhere outside iCloud-synced folders — see Environment gotchas below.

```bash
brew install node@24 postgresql@16
brew services start postgresql@16
createdb mail_triage

npm install
cp .env.example .env          # then fill in DATABASE_URL and AUTH_SECRET
npx prisma migrate deploy
npx prisma generate
npx tsx prisma/seed.ts
npm run dev
```

## The log is a drill-down, not one long table

`/log` opens on the companies, each with a document count. Choosing one shows the
document types within that company. Only the third level lists documents. The URL is the
position — `?entity=…&type=…` — so every level is linkable and the back button works.

`entity=none` and `type=none` reach the documents whose entity or type was never
established. A screen that navigates by entity would otherwise have no route to them.

Two things skip straight to the list: a search, because looking for a filename confined
to one company makes little sense, and the removed-documents view. The breadcrumb says
so rather than inventing an entity step that was not taken.

Counts run through the same `buildWhere` as the rows, so the Main/Ops Perfection split
and a member's restriction to their own documents apply to both. A tile promising 42
documents that opens onto 3 would be worse than no count.

Export follows the position: everything at the top, one company at the second level, the
filtered list at the third. It needs no code of its own — the route reads the same
params. Decision and status filters appear only at the third level, where there is a
list to refine; entity and type are the navigation and are no longer counted as filters,
so clearing keeps where you are.

## Autopay is not always all of the bill

`AutopayRule.coversFullBalance` is false for an arrangement that settles only part of a
bill — a card where the minimum or finance charge is drafted automatically while the
principal is still paid by hand. Such a rule never archives: the automatic half is
handled, the rest is still someone's job, and filing the document away is how that half
goes unpaid. It escalates instead, quoting the caveat from the rule's notes.

Two things had to change for autopay rules to be worth entering at all:

- **A due date on an automatically paid bill is expected, not alarming.** The rule that
  escalates an archive when the page states a deadline used to fire on every bill, since
  every bill has one — which meant a confirmed autopay rule archived nothing. It no
  longer applies when the reason is AUTOPAY.
- **A statement showing a balance due is a bill.** Types that file by default used to
  short-circuit before the autopay list was ever consulted, so a card statement was
  filed as informational without anyone asking whether the payment was automatic. When
  the page asks for money, the autopay list decides.

## Two rules that carry most of the volume

**The document body beats its filename.** A scan's name is informal and often inherited
from whatever handled it before: `CP_07-13-26_CAEDD_FormDelinquency.pdf` was addressed,
in its body, to CO/LAB OPS PERFECTION, LLC. The filename parser sets an entity at upload
from that prefix; the reader then reads the real addressee. Until the reader's answer
reached the record, the review screen grouped that document under the wrong company and
a quick archive would have filed it there for good — which matters most for OP, the one
entity that has to stay separate. The body now wins, on documents nobody has reviewed
yet, recorded with both values so the move is visible and reversible.

**Nothing owed, no deadline, no stated risk is a confident archive.** Transfer
confirmations, statements, lender rate sheets, a vendor's contact card — a large share
of a real month. All of it used to reach the autopay lookup, because those types fall
through to ASK, and came back as "not on the autopay list" as though a rate sheet were
an unpaid bill. That question only means something for a document that asks for money.
When none of the three signals of an obligation is present there is nothing to decide,
and saying so is an answer rather than a doubt. Ambiguity is reserved for the real
questions: is this ours or personal, is this really not on autopay, whose is this.

## The reader deciding for itself

Off until an owner turns it on, on the Review screen. Off is the honest default: a
reader that files documents on its own is a different product from one that proposes,
and that is not a decision to make by omission.

Switched on, a decision is committed without a click only when every one of these holds
(`scoreDecision` in `src/server/ai/suggest.ts`) — each is a veto, not a weight, so a
single unresolved doubt can never be outvoted by confidence elsewhere:

- the reading itself was clear (extraction confidence at or above 0.85)
- the entity is known — not knowing whose document this is blocks every other question
- the document type is known
- the filing rules produced a stated reason, so the decision can be audited later
- nothing was flagged ambiguous by the merge rules

A flagged row asks for what is actually missing rather than offering the same three
answers. When the reader cannot tell whose document it is — the common case, since a
scan often names a trading company or a person — the row offers the entity list instead
of pay/archive/spam, which all presuppose the answer. Choosing one re-reads the document
with the gap closed, so it comes back with a real proposal (and files itself, if that is
on) rather than leaving a second guess to make. "Not company mail" is one of the choices,
and archives with `NOT_COMPANY_MAIL` — personal post reaches a business scan pile often
enough that the answer is worth recording.

Everything else goes to Review. What lands there is meant to be the genuine questions —
is this ours or personal, is this really not on autopay — not the whole batch.

**Decision confidence is not extraction confidence.** A personal insurance renewal was
extracted at 93%: the reading was excellent, and what was unknown was whose document it
was. Showing the extraction figure beside a decision invited exactly the wrong
conclusion, so the two are separate numbers and only the decision one gates autonomy.

Auto-decided documents are ordinary records: visible under "All" on Review, changeable
by the same buttons, and carrying a `DocumentEvent` whose actor is null and whose
payload says `via: "auto-reader"` with the reasoning and both confidence figures. Decide
and record, never decide and forget.

## AI-assisted reading

The reader runs on `claude-sonnet-5`, overridable with `ANTHROPIC_MODEL`. This call reads
a form and reports the fields on it; the archive-or-act judgement is made afterwards by
the deterministic filter and the merge rules, from what was read. Measured across six
documents — two entity matches by trading name, an incoming cheque, a personal renewal, a
solicitation and a lender rate sheet — Sonnet reached the same decision as Opus on every
one, at roughly a third of the cost per document. It reports confidence a few points
lower, so a document near the 0.85 auto-apply gate escalates where Opus would have filed
it; `ANTHROPIC_MODEL=claude-opus-5` re-reads a batch that needs it.

Set `ANTHROPIC_API_KEY` and uploads are read automatically; leave it blank and the
feature is simply off, with classification fully manual. There is no OCR step — Claude
reads scanned PDFs natively.

**The model reads; it does not decide.** It reports what the page says — addressee,
type, sender, amount, dates — and two judgements that cannot be made from the database:
whether this is a solicitation dressed as a notice, and whether it states a deadline or
risk. Whether a bill is on autopay stays with `src/server/action-filter.ts`, because
that is a lookup against the company's own records, evaluated on the document's date
rather than today, and it has to be exact rather than inferred.

Three rules govern how the two are combined (`mergeVerdict` in `src/server/ai/suggest.ts`):

- A stated deadline or risk **overrides** any suggestion to archive, however confident
  the autopay lookup was. Missing one of those is the failure this platform exists to
  prevent, and its cost is a penalty rather than the amount printed on the page.
- A solicitation is archived **only** when the model can quote the disclaimer that
  proves it. Thinking something looks like spam is not enough to bury it.
- Anything the model could not classify goes to a human, flagged ambiguous.

Nothing commits. Every field arrives on the classify screen pre-filled and editable, and
a decision is never pre-filled once a human has made one. Reads are cached on the
document, so opening a record repeatedly costs nothing after the first time.

Uploads kick a read off in the background via `after()`, so the suggestion is usually
waiting by the time someone opens the document; when it is not, the classify screen
offers to read on demand rather than showing a blank form.

## Review vs Classify

Two screens over the same data, for two different moments — not two ways to do one job.

**Review** (`/review`) is the batch sweep: a table grouped by entity with the PDF
alongside, and three one-click decisions (needs paying / no payment needed / spam). It
answers "what came in and what is it?" across a whole batch.

**Classify** (`/classify`) is the full form for one document: vendor, amount, dates,
folder, final filename, routing.

They share everything that matters. The quick buttons call `quickDecide()`, which runs
the same `assertDecisionCoherent()` invariants as the classify form and writes the same
audit event (tagged `via: "quick-review"`). The PDF viewer is the same permission-scoped
`/api/files/[id]` route.

The distinction the UI has to keep honest: a quick decision decides a document, it does
not **file** it — no final filename, no folder. So a decided row shows "✓ Reviewed" and,
when it still lacks a home, a "Not filed" link through to the classify form. Reviewed
never gets to mean finished.

A quick archive applies `FYI_STATEMENT` ("seen, nothing to do") rather than `OTHER`,
and the row then offers a reason dropdown so it can be sharpened to autopay or incoming
check in one click. Defaulting everything to OTHER would technically satisfy the
archive-needs-a-reason constraint while making it useless six months later.

## Checks

`/checks` lists incoming third-party checks on their own, with a per-company filter and
a running total for reconciliation. Deliberately read-only: these are archived on
arrival and never enter a queue, and what action belongs here is still an open question.

## Bills to pay

`/bills` is every open document with money to send out, in one place, grouped by how
soon it is due — overdue, within a week, later, no date on the document — with a total
per group and two headline figures above.

It exists because the master log answers "what happened to this document" and a queue
answers "what is mine", and neither answers the only question a payment run asks: what
has to leave, and when. Three actions sit on each row: **Done** (paid and finished),
**Archive** (nothing to pay after all) and **Spam**. The last two go through
`quickDecide`, the same path and the same invariants as the classify form and the review
table, and they are only rendered for people who triage — the server refuses them for
anyone else, and a button that always errors is worse than no button.

A MEMBER sees only bills routed to them; everyone else sees the whole group's.

## Bills paid, and the proof

`/paid` is the counterpart to Bills to pay: that screen is the work ahead, this is the
record of what is behind. Grouped by month, because that is the unit it gets read in —
reconciling a statement, or answering "what went out in July".

Two ways in, neither the lesser path. **Mark paid** on a bill records the payment and
closes the bill in one act; splitting those is how a paid bill ended up with no record
of what was paid, when, or by whom. **Record a payment** enters one that happened
outside the platform — paid before the scan arrived, or never scanned at all. Both go
through the same form and write the same row.

`Payment` is its own table rather than a state on `Document`, for two reasons. A receipt
is not incoming mail: pushing it through the triage pipeline would put every proof of
payment into the Review queue asking to be classified. And a payment carries facts a
document does not — when the money actually left, how, and how much of the balance it
covered. `documentId` is nullable, and deliberately **not** unique: one statement can
take more than one payment, which is exactly the Marquette Bank case where the minimum
is drafted and the principal paid by hand.

The receipt itself is stored the same way document scans are, keyed off the payment row,
and served from `/api/receipts/[id]` — by payment id, so the tenant check happens before
any bytes are read. Uploads take the same two paths as documents (presigned direct when
object storage is configured, inside the form action otherwise), because a photo of a
receipt clears Vercel's 4.5 MB body cap without trying. Images render in an `<img>` and
PDFs in a frame: an image in an iframe sits at its natural size in the corner.

A payment with no receipt says **No receipt** on the row and is counted at the top of
the screen. That is the one row an audit stops on, and the usual reason is simply that
the proof turned up later — so the row carries the button to attach it.

## Reading a document without leaving the screen

Every list — queue, bills, checks, the master log — opens the PDF in place from a
chevron at the end of the row (`src/components/pdf-peek.tsx`). Opening a document used
to mean the classify screen, a form of a dozen fields when all that was wanted was a
look at the page, or a new tab, which loses your place in the list.

The frame only mounts once expanded, so a list of forty documents does not fetch forty
PDFs, and the native viewer's thumbnail sidebar is turned off (`navpanes=0`) — it costs
a third of the width to show one page. "Edit the details" inside the expanded area is
the way through to the form, for the times the form is actually wanted.

## Visual language

The company's own navy `#1B3A6B` and gold `#C9922B`, so the app matches the documents
and decks the team already sees. Everything else derives from those two rather than
coming from a generic palette. Tokens live in `src/app/globals.css`; shared component
shapes in `src/lib/theme.ts`.

Light only, deliberately — navy on white is the brand, and a dark theme would be a
second design to keep in step.

Navy and gold carry the brand; a wider set of hues carries meaning, so a screen of
forty documents can be read by colour before it is read by word. The rule is that a hue
is spent on one idea and never a second — money in is always teal, a tax authority
always plum — which is what makes the colour worth anything. Every assignment lives in
`src/lib/theme.ts` and nowhere else.

- **The top bar is navy.** It separates "where am I in the app" from "what am I working
  on", and stops the whole screen reading as one continuous sheet of pale grey.
- **Entity colour comes from the entity's `code`**, not from hardcoding CP or MMT and
  not from its position. Codes belong to a company group and the next group onboarded
  has different ones, so the code is hashed into an 8-slot palette and any group gets
  colours for free. It was `sortOrder % 8` until the real data proved that wrong: the
  seeded orders are 10, 20, 30, 40, 50, and modulo eight put **CP and OP on the same
  colour** — OP being the one entity that must never be mistaken for another. A code is
  also stable when someone re-orders the entities, which a position is not.
- **The company is a card's loudest signal**: a coloured left edge plus the tag. It is
  the first question anyone asks of a piece of mail, and an edge answers it from further
  away than a pill does.
- **Document types** have their own hue and icon, keyed on the type's `code` with a
  generic fallback because types are editable per company group. Gold for a bill, teal
  for a check (money in — the one piece of good news anywhere in the app), plum, clay
  and violet for the federal, local and payroll authorities so three notices in a row do
  not blur into one, red for spam.
- **What a document asks of you** — pay, confirm, review — is a pill, not a section
  heading. One person's queue mixes all three, and splitting a short queue into three
  lists made it look like three chores.
- **Status** — gold for waiting, navy for in progress, green for done, grey for
  archived. Waiting reuses the brand gold on purpose: "needs attention" and the accent
  colour are the same idea, so they reinforce instead of competing.
- **Overdue** is the one thing allowed to interrupt: a red pill with a clock, not just
  red text. Red appears nowhere else on a bill screen, which is what keeps it meaning
  "today" rather than "this week".

Colours are written out literally in `theme.ts` rather than built from a hue name.
Tailwind generates utilities by scanning the source text, so `bg-${hue}-100` compiles to
a class that does not exist in the stylesheet.

Anything clickable shows the hand cursor, and every button moves a pixel and changes
colour when pressed. The first half was a missing default rather than a preference:
Tailwind v4's Preflight sets `appearance: button` on `<button>` and deliberately stops
short of `cursor: pointer`, so the browser's own default won and every button in the app
showed a plain arrow while links beside them showed a hand. The second half is the same
problem from the other side — with only a hover state, the only way to know a click
registered was to wait and see whether the screen changed. Both live in
`src/app/globals.css`; the per-button colour change is in the `BTN` tokens.

The corollary is that an action has to look like a control. Several were underlined prose
— Save, Revoke, Restore, End, Clear filters — which is why the app read as "writing, not
buttons". They are bordered buttons now.

Type is Inter for reading and Plus Jakarta Sans for headings and figures — wider and
heavier at the same size, so a title reads as a title without being twice the body size.
JetBrains Mono only where alignment carries meaning: filenames and entity codes. Money
and dates use tabular figures so columns line up.

One thing to watch when passing icons around: a lucide icon is a component, and a
component cannot cross from a server component into a client one. `NavLink` therefore
takes an icon **name** and holds the map itself.

## When the reader cannot read something

A read fails for two reasons that look identical from the outside: the API was briefly
unavailable, or the file genuinely cannot be read. The failure used to be written into
`aiSuggestion` so that one bad file could not block the queue behind it. That worked,
and cost more than it saved — the field then held something that was not a conclusion,
"documents still to read" stopped counting it, and nothing could ever retry it. During
an import of hundreds, which is exactly when a rate limit or a 529 happens, a single
transient error retired a document silently.

Attempts are counted on the document instead (`aiReadAttempts`, `aiReadError`).
`MAX_READ_ATTEMPTS` is 3: a transient failure clears long before the third try and a
corrupt scan never will, which tells the two cases apart without anyone deciding. After
three, the row says "Could not be read" with the message behind it, the Review header
says how many, and one button puts them all back — for the case where the failures were
an outage rather than the files.

## Duplicates

Both upload paths — the direct-to-storage one and the fallback — hash the file and, on
an identical sha256, record a `DUPLICATE_OF` link to the copy that arrived first.
Nothing is refused: the log never loses a row, and a scan that genuinely arrived twice
is a fact about the mail.

The link was only ever shown on the classify screen, which meant a re-uploaded folder —
a normal accident during an import, or after a partial failure — put a second copy into
Review to be decided all over again. The mark now appears on the row in both Review and
the master log, and links to the original.

## Getting back out

Two different questions that look like one.

Inside the master log's drill-down, "back" means **one level up** — companies, then
types, then documents — so it is an ordinary link to a known place. It is a visible
button rather than only the first breadcrumb, because small text links read as a label
rather than as something to press. A search or the removed view jumped straight to the
document list without passing through a company, so their button goes to the top instead
of to a level nobody visited.

On a document (`/classify/[id]`), "back" means **where you came from** — the log, the
review sweep or a queue card, and no single href is right for all three. That one pops
browser history, falling back to the log for a link opened in a fresh tab, where
`router.back()` would be a button that does nothing.

## Searching for a filename

The log's search matches the generated tsvector, the vendor name, **and** both filename
columns with ILIKE. The last part is not redundant: Postgres's text-search parser
classifies `MUNAR_7-5-26_Berkheimer payment.pdf` as a single "file" token and indexes it
whole, so no word inside a filename was reachable through full-text search at all —
typing "Berkheimer" matched nothing while the box promised to search filenames.
Trigram indexes on `original_filename` and `final_filename` keep the substring match
cheap.

## Passwords

Admin-set only: no self-service change, no reset email. An admin sets one here and tells
the person what it is.

Two things follow from that, and they shape the screen:

- **The field is not masked, and Generate is the main way to fill it.** Masking protects
  a password from someone reading over your shoulder, which is not the situation — the
  admin is choosing one *in order to say it out loud*. Generate produces four groups of
  four from a 32-character alphabet with no `l`, `1`, `o` or `0`: 80 bits of entropy,
  still readable down the phone. A password a person invents under time pressure is
  `colab2026`.
- **It stays on screen after saving** until dismissed, because that is the only moment it
  can be read.

**A password that was set and never used stays readable on the member's row.** That is
the one that actually goes missing: set on Monday, the person rings on Thursday having
never signed in, and nobody wrote it down. It is stored alongside the hash in
`pendingPassword` and cleared the moment that account signs in by either method, so what
the database holds in readable form is only ever a credential nobody has used yet.

**A password already in use cannot be read back, and that is not a display setting.**
`passwordHash` is scrypt — the database holds enough to check a password and not enough
to reproduce one, which is what stops a copy of the database being a list of everyone's
working credentials. This project has already rotated a leaked database URL once, so
that is a real exposure and not a theoretical one. The way back from "nobody remembers
it" is a new password, which Generate makes a two-second job, not a lookup.

## The board

`/` is the board: every open action item, from every company, in one shared list. It
replaced a per-person queue, and the reason is the point — a queue only its owner can
see is a queue where work stops invisibly. The week somebody is away, seven bills sit in
their name and no other screen says so.

So the list is shared and whose an item is became a tag on the card rather than the limit
of what you may look at. It still opens on your own items, because that is what you came
to do; the tab beside it says how many belong to everybody else, which is the sentence a
private queue could not say. A third tab counts the ones routed to nobody — on a shared
board that is the item everyone assumes somebody else has.

Grouped by company, because that is the first question anyone asks of a piece of mail and
it is how the people reading it think.

Four answers fit on a card, and until this existed there were two:

- **Mark paid** — records the payment and its receipt, and closes the bill in one act.
  Green on a bill because on a bill that is the answer. `Done, no payment` sits beside it
  quietly for a bill settled outside the platform.
- **Hand off** — reassigns and rewrites what is being asked, so confirm → pay is one
  document moving rather than two open assignments.
- **Just filing** / **Spam** — it needed nothing after all. This was the gap: the only
  place to say "this is spam" was the triage screen, so the person a document was routed
  *to* could not say it. Both archive with the reason recorded.
- **I'll take it** — puts your name on an unowned item without a hand-off dialogue.

`canDecide` is who may press them: everyone except VIEWER and the scanner, MEMBER
included. Any open action item, not only your own — deliberately, since work only one
person can finish is work that stops when they are away, and `DocumentEvent` records who
actually did it. It is narrower than it sounds: this is only items somebody has already
decided need a person. Deciding what an *unreviewed* document is stays on Review, with
the PDF open.

## Matching a scan to a company

Two kinds of alias, matched differently, and the difference is the whole point.

A **NAME** alias is what is printed on the document — "Co/LAB Lending", "Keystone
Alliance Mortgage". It is searched for *inside* longer text, so it can only ever be a
hint: a name that appears in two companies' names identifies neither.

A **FILENAME** alias is the word whoever scans the post types at the front of the file —
`MUNAR_9-8-26_…`. It is compared whole and it wins outright.

That second tier exists because of one word. "MUNAR" is the prefix on every Munar
Mortgage scan and it also sits inside "Marsh & Munar Team", so as a substring it matched
two companies, the parser correctly declined to choose between them, and a whole batch of
obviously-Munar files arrived as "Entity not identified". Compared whole it names exactly
one. Two companies claiming the same prefix is still refused rather than guessed — that
would be a configuration mistake, and picking one would hide it.

The prefixes are not invented; they were read off 352 historical scans, typos included,
because a typo is not a reason for a document to arrive unidentified.

When nothing matches, the Review row carries a company picker of its own. It used to
appear only when the AI had read the document and said it could not tell — so a document
that had not been read yet offered pay, archive and spam, three answers to a question
nobody could answer. Naming the company there re-reads the document only if it had
already been read; on an unread one it just fills the field, since the sweep is about to
read it anyway with the company now known.

## Roles, and what they are not

Access roles say what a person may **see and change**: OWNER, ADMIN, OPERATOR, MEMBER,
VIEWER, UPLOADER. They deliberately say nothing about who handles which document.

Four separate questions, in `src/server/session.ts`, each a positive list so a role
added later starts with nothing:

| | who | what it opens |
|---|---|---|
| `canConfigure` | OWNER, ADMIN | Settings: companies, types, vendors, autopay, members |
| `canTriage` | + OPERATOR | upload, AI read, classify, import |
| `canUpload` | + UPLOADER | the upload screen |
| `canWork` | everyone except UPLOADER | queues, bills, the log, documents |

This was two questions until the scanner needed an account. `isAdmin` answered both "can
this person triage?" and "can this person change configuration?", so the role you give
somebody to upload and classify also opened the autopay rules — the rules that decide
which bills are safe to archive without a human ever seeing them. Splitting them also
closed a smaller hole: four Settings screens were readable by any signed-in member,
because only the write actions had been guarded.

UPLOADER is the narrowest role and exists for one person: whoever scans the post. One
screen, no log, no queue, and no document once it is uploaded — `/api/files` and the CSV
export answer 404 for them, not just the pages. Everything else redirects there, so a
stray link or an old bookmark lands somewhere that works.

There is no permanent "payer" and no permanent "confirmer". In practice whoever pays or
confirms varies document by document — the same colleague may confirm one item and pay
the next — so that lives on the document as `actionKind` (PAY / CONFIRM / REVIEW), set
during classification. The dashboard groups a person's items by it, which is why one
person can legitimately appear in more than one group at once.

Handing work on is a reassignment, not a second assignment: one assignee and one action
at a time. When a confirmer is satisfied they hand the document on as PAY, and the step
they finished stays in `DocumentEvent`. That keeps every dashboard honest — it shows
only what is genuinely someone's right now.

## Signing in

Two methods, one allowlist. Google for anyone with a Workspace account, and email +
password for those without one. A person can have both; the email is the identity.
Passwords are admin-set in Settings → Members — there is no self-signup, no reset email,
and no self-service change.

Sessions are JWT because the Credentials provider requires it. That would normally
weaken revocation, except `getSession()` re-reads the membership on every request, so
deactivating someone locks them out immediately. The token proves identity; the
membership row decides access.

Password hashing is scrypt from Node's standard library (`src/server/password.ts`) —
memory-hard, and no security-critical dependency in the supply chain.

## The two invariants

Everything else in this codebase is negotiable. These two are not:

**1. `disposition` is not `status`.** `disposition` answers *archive or send for
action?*. `status` answers *is the human done with it?*. An archived incoming check is
still logged and filed — it just never enters a queue. Collapsing these into one field
is the mistake that bites in month three.

**2. Archiving always states a reason.** `dispositionReason` is required whenever
`disposition = ARCHIVE`, enforced by a database CHECK constraint rather than
application code, because it is the one rule that must never bend. It is what makes
"why wasn't I shown this?" answerable months later.

## The action filter

The core business rule, proven over months of manual operation. After reading a
document, it is either archived or sent for action.

Archive: confirmed autopay for that vendor **and** entity · incoming third-party checks
· solicitations disguised as official notices (labor-law poster mills, LLC "good
standing" resellers — they self-disclose in fine print) · statements and FYI notices.

Send for action: any government notice bearing a deadline, however small the amount ·
manual invoices not on the autopay list · anything carrying penalty, collections,
legal, or cancellation risk.

**Ambiguity always resolves to action, never to silent archive.** A vendor on autopay
for one entity but not the one on the document is ambiguous, and surfaces to a human.

## Schema notes

- Multi-tenancy is `companyGroupId` on every scoped table, single database.
- Entity codes, document types and folder trees are **data, not enums** — a new company
  group brings its own.
- `Entity.isSegregated` is view-level separation only, never a permission. Everyone can
  still see the entity; it just sits in its own tab.
- `Document.storageKey` is nullable so a historical log row can exist before its PDF is
  attached (Phase 1.5 import).
- Nothing in the master log is hard-deleted — `deletedAt` only. The log's delete button
  removes a row from view and records who did it; the record, the stored file and the
  event history stay intact, and "Removed documents" lists them for restoring. A filed
  document is evidence that something arrived and what was decided about it, which is
  the one thing an audit log cannot be allowed to lose.
- `prisma/sql/invariants.sql` holds the CHECK constraints, the generated full-text
  column and the partial indexes. Prisma cannot express these, so if the initial
  migration is ever recreated they must be re-appended:
  `cat prisma/sql/invariants.sql >> prisma/migrations/<ts>_init/migration.sql`

## Deploying

Vercel (app) + Neon (Postgres) + Cloudflare R2 (files).

The build runs `prisma generate && prisma migrate deploy && next build`. Generate is not
optional: `src/generated` is gitignored, so without it Vercel compiles against a client
that does not exist. Migrate deploy runs there so a deployment never lands on a schema
its code does not expect.

**Which database am I about to touch?** `npm run db:target` answers it without
connecting to anything: it prints the host and database name, password masked, **and
which env file each value came from** — once for the scripts and once for the app,
because those two resolve differently. Every schema-changing or destructive script runs
it first: `db:migrate`, `db:deploy`, `db:seed`, `demo:seed`, `demo:purge`. Each refuses
and explains itself when the target is production (named by `PRODUCTION_DB_HOST`), when
it is a remote host and nothing says which one production is, when `DATABASE_URL` and
`DIRECT_URL` are different databases, or when the app and the scripts would disagree.
`ALLOW_PRODUCTION_DB=1` is the deliberate override. The guard also runs inside the seed
and purge scripts, so invoking them with `tsx` directly is not a way around it.

**Connection strings go in `.env`, never only in `.env.local`.** Next.js reads
`.env.local` at a higher precedence than `.env` (its documented order: `process.env`,
`.env.$(NODE_ENV).local`, `.env.local`, `.env.$(NODE_ENV)`, `.env`), while
`prisma.config.ts` and every script here use `import 'dotenv/config'`, which reads
`.env` and nothing else. So a string in `.env.local` points the app at one database and
leaves every migration and seed on another — the app runs, the migration reports
success, and the two drift until something breaks for a reason that makes no sense. That
is the single most expensive mistake available in this repository, which is why a script
refuses rather than warns.

**Two connection strings, and getting them backwards is a real bug.** `DATABASE_URL` is
Neon's *pooled* string (host contains `-pooler`) and is what the running app uses — a
serverless runtime opens many short-lived connections and will exhaust a direct
connection. `DIRECT_URL` is the *unpooled* string, used only by migrations, because the
migration engine takes an advisory lock the pooler will not hold.

Required environment variables in Vercel: `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`,
`AUTH_URL`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `BOOTSTRAP_OWNER_EMAIL`,
`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.

**A preview deployment will not migrate anything unless you have given it its own
database.** Vercel applies an environment variable to every environment unless it is
scoped to one, so a preview build inherits production's `DATABASE_URL` by default — and
the build command migrates. Pushing a branch would then migrate production, and an added
enum value cannot be removed afterwards. `scripts/migrate-on-deploy.mjs` refuses that
build instead, with the four steps in its message: a Neon branch, `DATABASE_URL` and
`DIRECT_URL` scoped to Preview, and `ALLOW_PREVIEW_MIGRATIONS=1`. Production is
unaffected and migrates exactly as before.

Two more things differ on a preview. `AUTH_URL` has to match the preview's own hostname
or Google sign-in fails with `redirect_uri_mismatch` — email and password sign-in works
regardless, which is enough for a demo. And R2's CORS policy lists allowed origins, so
uploads over 4.5 MB fail from a preview hostname until it is added.

**R2 needs a CORS rule.** Files above 4.5 MB never travel through a server action —
Vercel rejects the request body at the platform edge on every plan — so the browser PUTs
them straight to R2 with a signed URL. That is a cross-origin request, and without a
CORS policy on the bucket the browser blocks it before it leaves. In the bucket's
Settings → CORS Policy:

```json
[{ "AllowedOrigins": ["https://triage.mycolabhq.com"],
   "AllowedMethods": ["PUT"],
   "AllowedHeaders": ["content-type"],
   "MaxAgeSeconds": 3600 }]
```

**The origin that belongs in there is the canonical host, not the Vercel one.** Since
middleware started sending every production request to the host named by `AUTH_URL`,
that is the only address a browser ever uploads from — a bucket whose policy still lists
`*.vercel.app` blocks the preflight, and the upload screen shows `Failed to fetch`
beside every filename, which reads as a complaint about the files. It is not: the
request never left the browser. The form now falls back to sending files under 4 MB
through the server when this happens, so the post still gets in, but slowly and without
the large scans — fixing the policy is what makes uploads work properly again.

The R2 bucket must stay private. Files are served by `/api/files/[id]`, which checks
membership and assignment before returning a byte; a public bucket would route around
that entirely.

Google OAuth needs the production origin and `/api/auth/callback/google` redirect added
to the existing client — added, not replacing localhost.

## Environment gotchas

**Do not put this project under `~/Documents` or `~/Desktop` on a Mac with iCloud
Drive's "Desktop & Documents" sync enabled.** iCloud evicts `node_modules` files to the
cloud as *dataless* stubs, so every `require` blocks waiting on a download and some
reads fail outright with `ECANCELED`. Symptom: `next build` hangs forever without
printing a single line, main thread parked in `uv_sem_wait`; `npm install` and
`tsc --noEmit` take many minutes or never finish. Moving the project to `~/Developer`
took `npm install` from minutes to 9 seconds and `next build` to 3.2 seconds.

To check a directory: `xattr -p com.apple.file-provider-domain-id .` — if that
attribute exists, the folder is synced. `find node_modules -flags +dataless` lists
evicted files.

Node is pinned to the LTS line (`.nvmrc`, `engines`). Node 26 is *current*, released
after Next 16's support matrix.

`next.config` is `.mjs` rather than `.ts`, which avoids Next's TypeScript config
loader. Not required — it was changed while chasing the hang above — but harmless.

npm 11 blocks package install scripts by default. Prisma needs its engine:
`npm install-scripts approve @prisma/engines prisma`.

## Prisma 7 gotchas

The connection URL lives in `prisma.config.ts`, not `schema.prisma`, and `.env` is no
longer auto-loaded (hence `import 'dotenv/config'`). `PrismaClient` takes a driver
adapter — see `src/server/db/client.ts`. The CLI is pinned to exactly 7.10.0 because
`prisma@latest` currently resolves to an 8.0 release candidate.
