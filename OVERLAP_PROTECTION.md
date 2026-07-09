# How Transaction Date-Overlap Is Prevented

## The rule

A consultant's two transaction date-ranges (`startDate` to `endDate`) must never overlap.
Example: "1 June - 5 June" and "3 June - 8 June" for the same consultant conflict (3-5 June is
shared) and must be rejected.

## Why SQL, not JavaScript

The check is expressed as SQL joins against the staging table rather than loops in Node,
because the comparison is inherently cross-row (every row must be checked against every other
row for the same consultant). Doing that in application memory means loading all of a
consultant's ranges into a JS structure and comparing pairs there; doing it in SQL lets the
database use its indexes and stay correct at any row count without Node's memory growing.
See `src/services/transaction.service.js` for the actual queries.

## The 3 checks (all run against the staging table, before anything is committed)

### 1. Missing consultant check

Confirms every `consultantId` in the uploaded file already exists in the `consultants` table.

```sql
SELECT s.row_number, s.consultant_id
FROM transaction_import_staging s
LEFT JOIN consultants c ON c.consultant_id = s.consultant_id
WHERE s.batch_name = :batchName AND c.consultant_id IS NULL
```

### 2. Intra-batch overlap (two rows in the *same* upload collide)

Self-joins the staging table against itself, for the same consultant, using the interval-overlap
formula below.

```sql
SELECT a.row_number, b.row_number, a.consultant_id
FROM transaction_import_staging a
JOIN transaction_import_staging b
  ON a.batch_name = b.batch_name
 AND a.consultant_id = b.consultant_id
 AND a.id < b.id                                          -- each pair counted once, not twice
 AND a.start_date <= b.end_date AND a.end_date >= b.start_date
WHERE a.batch_name = :batchName
```

### 3. Cross-batch overlap (new row collides with an already-committed transaction)

Joins the staging rows against the real `consultant_transactions` table.

```sql
SELECT s.row_number, s.consultant_id, t.start_date, t.end_date
FROM transaction_import_staging s
JOIN consultant_transactions t ON t.consultant_id = s.consultant_id
 AND s.start_date <= t.end_date AND s.end_date >= t.start_date
WHERE s.batch_name = :batchName
```

## The interval-overlap formula

Two ranges `(a.start, a.end)` and `(b.start, b.end)` overlap exactly when:

```
a.start <= b.end AND a.end >= b.start
```

This one condition covers every overlap shape - partial overlap on either side, one range fully
inside the other, and identical ranges - with a single comparison, no special-casing needed.

## All-or-nothing guarantee

If **any** of the three checks finds a problem (missing consultant, intra-batch overlap, or
cross-batch overlap), the entire uploaded file is rejected:

- The transaction is rolled back.
- The staging rows for that batch are discarded.
- Nothing is written to `consultant_transactions`.
- Every error found (across all three checks, not just the first one hit) is returned together,
  each tagged with its row number - so the file can be fixed in one pass instead of a
  fix-one-error-per-upload cycle.

There is no partial save: either every row in the file makes it in, or none do.
