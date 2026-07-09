# Talent Micro Project - Consultant Payout Engine

Calculates eligible payout for consultants at scale (target: 15 lakh consultants, 30-45 lakh
monthly transactions) and produces a bank-transfer output file per batch.

Stack: Node.js, Express, **Sequelize** (MySQL), MySQL 8.4.

## Setup

```bash
npm install
cp .env.example .env        # edit DB credentials if needed
npm run db:migrate
npm run db:seed             # loads status/TDS/shift master data
npm run dev                 # http://localhost:4000
```

MySQL on this machine runs as a plain background process (not a Windows service) because the
install had no admin rights available - see `D:\mysql-config\start-mysql.ps1` (run after every
reboot) and `install-service-as-admin.ps1` (one-time, run elevated, to make it a real
auto-starting service instead).

## Schema

| Table | Purpose |
|---|---|
| `consultants` | Master consultant record. PK = business `consultant_id`. |
| `consultant_transactions` | Imported hours-worked rows, tagged with a `batch_name`. |
| `payment_outputs` | Calculated payout per consultant per batch (bank-transfer file). |
| `status_master`, `tds_master`, `shift_master` | Lookup tables (extensible without code changes). |
| `import_batches` | Audit trail: every import/calculation run, its row counts, and full error list. |
| `consultant_import_staging`, `transaction_import_staging` | Scratch tables used only during an import (see Design Decisions #3) - always empty between requests. |

## APIs

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/consultants/import` | multipart `file` (.xlsx) + `batchName` - bulk create consultants |
| POST | `/v1/consultants/inactivate` | multipart `file` (.xlsx, single `consultantId` column) |
| POST | `/v1/transactions/import` | multipart `file` (.xlsx) + `batchName` - bulk create transactions |
| POST | `/v1/payroll/calculate` | JSON `{ "batchName": "..." }` - aggregate + write payout output |
| GET | `/v1/payroll/output/:batchName` | paginated payout rows for a batch |

All bulk-import endpoints are **all-or-nothing**: if any row fails validation, duplicate-checks,
or overlap-checks, nothing is written and the full list of row-level errors is returned so the
caller can fix the sheet and re-upload once - per the assignment's explicit requirement.

## Sample data generators

```bash
node scripts/generateConsultants.js 100000
# import the file, then:
MIN_TXN=1 MAX_TXN=2 MONTH=2026-06 CONSULTANT_LIMIT=100000 node scripts/generateTransactions.js
```

Both scripts accept any row count - `node scripts/generateConsultants.js 1500000` produces the
assignment's full 15L target file. **Measured performance numbers in `PERFORMANCE.md` use 1
lakh consultants / 1.5 lakh transactions instead of 15L/45L** - this dev machine has ~3.9GB RAM
(see `PERFORMANCE.md`), and generating + repeatedly re-importing a 140MB+ file for every
tuning iteration wasn't a good use of time on it. The code path is identical at either scale
(that's the point of the staging-table design - memory use doesn't grow with file size); what
changes at 15x the volume is purely wall-clock time, extrapolated in `PERFORMANCE.md`.

`generateTransactions.js` reads real consultant IDs back out of the DB and builds each
consultant's date ranges as non-overlapping contiguous blocks by construction, so it can never
itself produce a file that fails the overlap rule (useful for isolating "is the API slow" from
"is the API rejecting my test data").

## Design decisions & assumptions

**1. `consultant_id` is the primary key (not a surrogate `BIGINT`).**
Every downstream table and every import/export file already speaks in the business
`consultant_id` (it's in the assignment's own column list). Making it the PK avoids an
extra lookup/join on the two hottest paths (transaction import's existence check, and
payroll calculation's join) at the cost of a slightly larger index than an integer would
be. At 15L rows a `VARCHAR(20)` PK index is still comfortably small; this would be
revisited only past far larger scale.

**2. Status / TDS-type / Shift are master tables, not enums.**
The assignment explicitly asks for status to support "more types" later and for TDS to be
"a master having types and percentage" - so both are real tables, joined at calculation
time, addable without a schema migration. `payTransferType` (IBAN/SWIFT/IFSC/CHEQUE) stayed
a fixed `ENUM` since the assignment lists it as a closed set of 4 values.

**3. Single-pass streaming import into a staging table - not "load everything into
memory" and not "read the file twice" either.** This is the one design that changed after
being measured on real hardware; see `PERFORMANCE.md` for the full before/after story.
Short version: two designs were tried and rejected before this one:
  - *Two-pass streaming* (read the file once to validate, again to insert) was memory-flat
    but slow - profiling showed ExcelJS's XLSX parse itself, not Joi or MySQL, dominates
    cost, so reading twice paid that cost twice (~939s to import 15L rows).
  - *Single-pass with the full row set buffered in Node* was fast (one parse) but
    **crashed with "JavaScript heap out of memory"** at 15L rows on this machine's ~3.9GB
    of RAM.

  The version actually shipped: the file is read **once**; each validated row is written
  into a small fixed-size chunk buffer (`config.import.chunkSize`, default 5000) that
  flushes into a `consultant_import_staging` / `transaction_import_staging` table (same
  transaction/connection) as soon as it fills. Node never holds more than one chunk of
  rows - the only thing that lives for the whole import is a `Set` of ID strings for
  in-file duplicate detection (~20-30MB even at 15L rows). Once the file is fully staged:
  - Duplicate/missing-reference/overlap checks become single SQL statements against the
    staging table (a `JOIN` for duplicates, a **self-join** for the transaction overlap
    rule - `a.start_date <= b.end_date AND a.end_date >= b.start_date` - both intra-batch
    and against the already-committed table), instead of building lookup structures in JS.
  - If any check finds a problem, the whole DB transaction is rolled back - the staged
    rows disappear along with it, and the real `consultants`/`consultant_transactions`
    tables are untouched.
  - If clean, promotion is one `INSERT INTO <real table> SELECT ... FROM <staging table>`
    - a single set-based statement, not a loop.

  This is the standard staging-table ETL pattern, and it's what let the API stay
  single-pass-fast without needing enough RAM to hold the entire file's worth of rows.

**3a. Every unique constraint the real table enforces gets its own pre-check.**
`consultants` has two unique columns - `consultant_id` (the PK) and `email` - and both are
checked (in-file duplicates via a `Set`, DB duplicates via a staging `JOIN`) before the
promotion INSERT runs. This was a real bug caught during testing: the first version only
checked `consultant_id` and let a duplicate `email` reach the `INSERT`, where MySQL's own
constraint rejected it - correctly rolling back, but as an opaque 500 instead of a clean,
row-numbered validation error. Lesson: every unique index on the destination table needs an
explicit pre-check, not just the "obvious" business key.

**4. Payroll calculation is one SQL statement, not a Node loop.**
`payroll.service.js` runs a single `INSERT INTO payment_outputs SELECT ... GROUP BY
consultant_id ... ON DUPLICATE KEY UPDATE` joining transactions + shift multiplier + TDS
percentage. Summing tens of lakhs of transaction rows is exactly what the database engine
is for; pulling them into Node to reduce in JS would be slower and memory-heavy for no
benefit. Re-running calculation for an already-calculated batch is safe (idempotent
upsert) - useful if transactions get corrected and the batch is recalculated.

**5. `payment_outputs` denormalizes name/bank details instead of joining at read time.**
A bank-transfer output file is a point-in-time snapshot - if a consultant's bank details
change after the file is generated, the already-generated (and possibly already-submitted
to the bank) output row must not silently change. Recalculating the batch explicitly
overwrites it (via the upsert), which is a deliberate action rather than an accidental one.

**6. Excel chosen over CSV for import/export because the assignment specifies it**, but the
streaming reader/writer (ExcelJS `stream.xlsx`) is used specifically because the regular
in-memory `Workbook` API cannot handle 15L-45L rows without extreme memory pressure and slow
parse times.

**7. `import_batches` audit table**, capped at storing the first 1000 row-errors per batch
(`MAX_ERRORS_STORED` in `importBatch.service.js`) - a 45L-row failure could otherwise try to
persist millions of error objects into one JSON column; the API response to the caller is
never truncated, only what's persisted for later audit.

## Performance results

See `PERFORMANCE.md` for the actual timings measured on this machine (consultant import,
transaction import, payroll calculation) against the 15L / 30-45L target volumes, and the
time spent on each part of this assignment.
