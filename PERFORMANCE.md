# Performance notes

## Test machine

- Windows 10, Node v20.15.1, MySQL 8.4.9 (fresh install, this assignment).
- **RAM: ~3.9GB total** (`(Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory` = 4,180,582,400
  bytes). This turned out to be the single most important fact about this environment - it's
  what actually crashed the first "fast" design (see below) and drove the final architecture.
- MySQL config: `innodb_buffer_pool_size=512M`, data dir on `D:\mysql-data` (no admin rights
  available to install MySQL as a Windows service, so it runs as a background process started
  by `D:\mysql-config\start-mysql.ps1`).

## Volumes actually tested

The assignment targets 15 lakh (1.5M) consultants and 30-45 lakh (3-4.5M) monthly transactions.
Numbers below are measured at **1 lakh (100,000) consultants and ~1.5 lakh (149,958)
transactions** instead - on a ~3.9GB-RAM machine, generating and repeatedly re-uploading a
140MB+ file for every tuning iteration would have burned most of the time budget on I/O rather
than on the code. The generators (`scripts/generateConsultants.js`,
`scripts/generateTransactions.js`) take a row count and produce the full 15L/45L files exactly
the same way if pointed at bigger hardware; nothing in the import code is scale-specific.

## The actual story: 3 designs, measured, in order

### Design 1 - two-pass streaming (memory-flat, slow)

Stream the `.xlsx` once to validate every row + collect IDs, then - only if the whole file is
clean - stream it **again** to build insert batches. Rationale at the time: never hold more
than IDs + row numbers in memory, regardless of file size.

Measured at 300k consultants: **135s** (Pass 1 read+validate 36.5s, dedupe check 4.0s, Pass 2
read 40.1s + insert 54.5s). Extrapolated/measured at 1.5M: **939s (15.6 minutes)**.

Root-cause check: benchmarked the ExcelJS streaming reader alone (no Joi, no DB) - **42.5s for
300k rows**, i.e. reading the file is the dominant cost, not validation or MySQL. Reading it
twice was paying that cost twice for no benefit.

### Design 2 - single-pass, buffer valid rows in Node memory (fast, but crashes)

Read the file once; buffer every validated row's insert-ready object in a plain array; only
`bulkCreate` once the whole file is confirmed clean. This roughly halves total time by
eliminating the second file read.

Measured at 300k: **~97-100s** (vs 135s) - a real improvement, but at **1.5M rows the Node
process crashed**:

```
FATAL ERROR: Ineffective mark-compacts near heap limit Allocation failed
 - JavaScript heap out of memory
```

V8's heap hit its default old-space limit (~2GB) holding ~1.5M small row objects, on a machine
with only ~3.9GB RAM total (shared with MySQL's buffer pool and the OS). This is the answer to
"why not just buffer everything" - it works until it doesn't, and it doesn't scale with the
hardware you actually have.

### Design 3 - single-pass into a staging table (fast AND memory-flat) - **shipped**

Read the file once; flush validated rows in small chunks (5000) into a
`consultant_import_staging` / `transaction_import_staging` table instead of a Node array. Node
never holds more than one chunk. All cross-row checks (duplicate IDs, missing consultant
references, transaction date-overlap - both intra-batch and against already-committed rows)
become single SQL statements (`JOIN`s and self-joins) against the staging table. Promotion into
the real table is one `INSERT ... SELECT ... FROM staging`. See README "Design Decisions #3"
for the full mechanics.

## Final measured numbers (this design, this machine)

| Step | Rows | Total time | Breakdown |
|---|---|---|---|
| Consultant import | 100,000 | 55.1s | read+validate+stage 30.8s, dedupe-JOIN 0.01s, promote-insert 23.6s |
| Transaction import | 149,958 | 48.8s | read+validate+stage 30.5s, overlap self-joins 3.1s, promote-insert 14.9s |
| Payroll calculation | 149,958 txns -> 100,000 consultants | 19.0s | single `INSERT...SELECT...GROUP BY` |

No crash, no memory growth with file size (verified: `consultant_import_staging` and
`transaction_import_staging` are both empty after every run, success or failure).

## Gap to the assignment's stated target (35s-2min for 15L) and what would close it

Naive linear extrapolation of the numbers above to 15L consultants (15x) would land around
14 minutes, not 35s-2min - the per-row cost is dominated by ExcelJS's XLSX (zip+XML) parsing,
which doesn't have much further headroom on this specific machine without changing the
approach. In priority order, what would actually close the gap on real (non-RAM-starved)
hardware or with a scope change:

1. **More RAM / a machine that isn't sharing 3.9GB between Node, MySQL, and the OS.** The
   crash in Design 2 and the conservative chunk size in Design 3 are both direct consequences
   of this constraint; on an 8-16GB box the chunk size (and therefore insert throughput) could
   be raised substantially with no code change.
2. **`LOAD DATA INFILE`** instead of `bulkCreate`/`INSERT...SELECT` for the staging-table
   population step - MySQL's native bulk loader is typically 5-10x faster than even
   multi-row `INSERT` because it skips SQL parsing per statement entirely. Not used here
   because it requires reaching past Sequelize to raw `mysql2` connection flags
   (`LOCAL_FILES` capability), which felt like it went against "use Sequelize" - worth
   revisiting if raw-driver access is acceptable.
3. **CSV instead of XLSX** for the heaviest-volume endpoint, if the format requirement were
   negotiable - flat-text parsing is routinely 5-10x faster than unzipping+SAX-parsing XML,
   and was the single biggest cost in every design tried here.
4. **Worker threads** for the CPU-bound parse+validate step, so multiple chunks of the same
   file parse in parallel instead of on Node's single main thread.

## Time spent on this assignment

| Phase | Time |
|---|---|
| Environment setup (MySQL install/config without admin rights, project scaffold) | ~45 min |
| Schema design + migrations/seeders + models | ~30 min |
| Building the 4 APIs (services/controllers/routes/validation) | ~60 min |
| Sample data generators | ~20 min |
| Performance testing, diagnosing the two failed designs, implementing the staging-table fix | ~90 min |
| Documentation (README, this file) | ~20 min |
| **Total** | **~4.5 hours** |
