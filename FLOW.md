# Complete Request Flow - Talent Micro Project

हर API request route से लेकर database तक कैसे जाता है, कौन सी service किसको call करती है, और
हर step पर actual code क्या करता है — यह सब यहाँ है।

---

## Layer Overview

```
HTTP Request
   │
   ▼
Route (src/routes/*.route.js)        - सिर्फ path -> controller mapping + multer middleware
   │
   ▼
Controller (src/controllers/*.js)    - req/res handle करता है, service को call करता है
   │
   ▼
Service (src/services/*.js)          - असली business logic यहीं है
   │
   ▼
Model (src/db/models/*.js) / raw SQL - Sequelize models + staging-table SQL
   │
   ▼
MySQL
```

हर controller `catchAsync` में wrap है ताकि कोई भी thrown error सीधे Express के error
middleware (`src/middlewares/error.js`) तक पहुँच जाए, बिना हर controller में try/catch लिखे।

---

## Flow 1 — Consultant Bulk Import

**`POST /v1/consultants/import`** (multipart: `file` + `batchName`)

### Step 1: Route + Multer

[src/routes/consultant.route.js](src/routes/consultant.route.js)
```js
router.post('/import', upload.single('file'), consultantController.importConsultants);
```
`upload.single('file')` ([src/middlewares/upload.js](src/middlewares/upload.js)) multer के
`diskStorage` से file को `uploads/` folder में एक random नाम से save कर देता है, और
`req.file.path` में वो path controller को मिल जाता है।

### Step 2: Controller

[src/controllers/consultant.controller.js](src/controllers/consultant.controller.js)
```js
const importConsultants = catchAsync(async (req, res) => {
  if (!req.file) throw new ApiError(httpStatus.BAD_REQUEST, 'Excel file is required (field name: file)');
  const batchName = req.body.batchName || `CONSULTANT_IMPORT_${Date.now()}`;
  try {
    const result = await consultantService.bulkImportConsultants(req.file.path, batchName);
    const statusCode = result.success ? httpStatus.OK : httpStatus.UNPROCESSABLE_ENTITY;
    res.status(statusCode).send(successResponseGenerator(result));
  } finally {
    await fs.unlink(req.file.path).catch(() => {});   // uploaded temp file हमेशा साफ होती है
  }
});
```
Controller खुद कोई business decision नहीं लेता — बस file path आगे भेजता है और response wrap करता है।

### Step 3: Service — यहीं असली काम होता है

[src/services/consultant.service.js](src/services/consultant.service.js) → `bulkImportConsultants`

**3a. Master tables load करना (एक बार, तिनों rows जितनी छोटी tables)**
```js
const [tdsMap, statusMap] = await Promise.all([loadTdsMap(), loadStatusMap()]);
```
`tds_master` और `status_master` को Map में load कर लेते हैं ताकि हर row पर DB query न करनी पड़े।

**3b. Audit record शुरू करना**
```js
const importBatch = await importBatchService.startBatch(batchName, 'CONSULTANT_IMPORT');
```
`import_batches` table में एक row बनती है (`status: PROCESSING`) — पूरे import की history।

**3c. Single-pass streaming read + staging table में chunk-wise insert**
```js
const t = await sequelize.transaction();
let buffer = [];
const flush = async () => {
  if (!buffer.length) return;
  await ConsultantImportStaging.bulkCreate(buffer, { transaction: t, validate: false });
  buffer = [];
};

for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  totalRows += 1;
  const { error, value } = consultantRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
  if (error) { errors.push({ row: rowNumber, message: ... }); continue; }
  if (!tdsMap.has(value.tdsTypeCode)) { errors.push(...); continue; }
  if (seenIds.has(value.consultantId)) { errors.push(...); continue; }   // in-file duplicate
  seenIds.add(value.consultantId);
  buffer.push({ batchName, rowNumber, consultantId: value.consultantId, ...restOfFields });
  if (buffer.length >= config.import.chunkSize) await flush();   // हर 5000 rows पर DB में flush
}
await flush();
```
`streamExcelRecords` ([src/utils/excelStream.js](src/utils/excelStream.js)) `.xlsx` को row-by-row
पढ़ता है (ExcelJS streaming reader बड़ी files के लिए, plain reader छोटी files के लिए — नीचे
"Bugs Found & Fixed" में इसकी वजह है)। Node की memory में कभी भी पूरी file नहीं होती — सिर्फ एक
chunk (5000 rows) + IDs का एक `Set` (duplicate पकड़ने के लिए)।

**3d. Database-level duplicate check — एक ही SQL JOIN से**
```js
const [dupRows] = await sequelize.query(
  `SELECT s.row_number AS row_num, s.consultant_id AS id
   FROM consultant_import_staging s
   JOIN consultants c ON c.consultant_id = s.consultant_id
   WHERE s.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
dupRows.forEach((r) => errors.push({ row: r.row_num, message: `consultantId '${r.id}' already exists in database` }));
```
1.5 lakh IDs को एक-एक करके query करने के बजाय, staging table को असली `consultants` table से
JOIN करके एक ही query में सारे conflicts मिल जाते हैं।

**3e. Decision point — All-or-nothing**
```js
if (errors.length > 0) {
  await t.rollback();   // staging रोलबैक हो जाती है, consultants table को कुछ नहीं होता
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', errorRows: errors.length, errors });
  return { success: false, batchName, totalRows, successRows: 0, errorRows: errors.length, errors };
}
```

**3f. Promotion — staging से असली table में, एक ही SQL statement से**
```js
await sequelize.query('SET unique_checks = 0, foreign_key_checks = 0', { transaction: t });
await sequelize.query(
  `INSERT INTO consultants (consultant_id, first_name, ..., tds_type_id, status_id, created_at, updated_at)
   SELECT s.consultant_id, s.first_name, ..., tm.id, sm.id, NOW(), NOW()
   FROM consultant_import_staging s
   JOIN tds_master tm ON tm.code = s.tds_type_code
   JOIN status_master sm ON sm.code = s.status_code
   WHERE s.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
await sequelize.query('SET unique_checks = 1, foreign_key_checks = 1', { transaction: t });
await ConsultantImportStaging.destroy({ where: { batchName }, transaction: t });
await t.commit();
```
Node एक भी row लूप नहीं करता यहाँ — पूरा insert database के अंदर, एक statement में होता है।

### Sequence Diagram

```
Client                Controller           Service                  MySQL
  │── POST /import ──▶│                    │                        │
  │  (file+batchName) │── bulkImport ─────▶│                        │
  │                    │                    │── startBatch ─────────▶│ (import_batches INSERT)
  │                    │                    │── stream+validate ──┐  │
  │                    │                    │  chunk of 5000 rows │  │
  │                    │                    │◀─────────────────────┘  │
  │                    │                    │── bulkCreate chunk ───▶│ (staging INSERT x N chunks)
  │                    │                    │── dup-check JOIN ─────▶│
  │                    │                    │◀── conflicting rows ───│
  │                    │                    │  [if errors] rollback ▶│
  │                    │                    │  [else] INSERT...SELECT▶│ (consultants populated)
  │                    │                    │── destroy staging ────▶│
  │                    │                    │── commit ─────────────▶│
  │                    │◀── result ─────────│                        │
  │◀── 200/422 JSON ───│                    │                        │
```

---

## Flow 2 — Consultant Inactivate

**`POST /v1/consultants/inactivate`** (multipart: `file` with single `consultantId` column)

यह list छोटी होती है (सिर्फ IDs, कोई bulk field नहीं) तो staging table की ज़रूरत नहीं — direct
in-memory `Map` काफी है:

```js
// src/services/consultant.service.js -> bulkInactivateConsultants
for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  const { error, value } = inactivateRowSchema.validate(record, ...);
  if (!error) seenIds.set(value.consultantId, rowNumber);
}
const existingIds = new Set(await findExistingConsultantIds([...seenIds.keys()]));
seenIds.forEach((rowNumber, id) => {
  if (!existingIds.has(id)) errors.push({ row: rowNumber, message: `consultantId '${id}' not found` });
});
if (errors.length > 0) { /* सब reject, कुछ update नहीं होता */ }

const idChunks = chunk([...seenIds.keys()], config.import.chunkSize);
for (const idsChunk of idChunks) {
  await Consultant.update({ statusId: inactiveStatusId }, { where: { consultantId: idsChunk }, transaction: t });
}
```
`findExistingConsultantIds` (नीचे) chunked `IN (...)` queries चलाता है, 8 queries parallel में
(`asyncPool`), ताकि 1 लाख IDs के लिए भी 750 sequential round-trips न लगें:

```js
// src/services/consultant.service.js
const findExistingConsultantIds = async (ids) => {
  const chunks = chunk(ids, config.import.dedupeChunkSize);   // default 2000/chunk
  const results = await asyncPool(DEDUPE_CONCURRENCY, chunks, (idsChunk) =>
    Consultant.findAll({ where: { consultantId: idsChunk }, attributes: ['consultantId'], raw: true }),
  );
  return results.flat().map((r) => r.consultantId);
};
```

---

## Flow 3 — Transaction Bulk Import (Overlap Detection)

**`POST /v1/transactions/import`** (multipart: `file` + required `batchName`)

Consultant import जैसा ही staging pattern, बस एक extra check — **date-range overlap** — जो पूरी
तरह SQL self-joins से होता है, JS में loop करके नहीं।

[src/services/transaction.service.js](src/services/transaction.service.js) → `bulkImportTransactions`

**Check 1 — क्या consultantId असली table में मौजूद है:**
```js
const [missingConsultants] = await sequelize.query(
  `SELECT s.row_number AS row_num, s.consultant_id AS id
   FROM transaction_import_staging s
   LEFT JOIN consultants c ON c.consultant_id = s.consultant_id
   WHERE s.batch_name = :batchName AND c.consultant_id IS NULL`,
  { replacements: { batchName }, transaction: t },
);
```

**Check 2 — इसी file के अंदर overlap (self-join, staging से staging):**
```js
const [intraBatchOverlaps] = await sequelize.query(
  `SELECT a.row_number AS row_num, b.row_number AS other_row, a.consultant_id AS id
   FROM transaction_import_staging a
   JOIN transaction_import_staging b
     ON a.batch_name = b.batch_name
    AND a.consultant_id = b.consultant_id
    AND a.id < b.id                                             -- हर pair सिर्फ एक बार गिनने के लिए
    AND a.start_date <= b.end_date AND a.end_date >= b.start_date  -- classic interval-overlap शर्त
   WHERE a.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
```

**Check 3 — पहले से committed transactions के साथ overlap (staging → real table):**
```js
const [existingOverlaps] = await sequelize.query(
  `SELECT s.row_number AS row_num, s.consultant_id AS id, t.start_date AS existing_start, t.end_date AS existing_end
   FROM transaction_import_staging s
   JOIN consultant_transactions t ON t.consultant_id = s.consultant_id
    AND s.start_date <= t.end_date AND s.end_date >= t.start_date
   WHERE s.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
```

तीनों checks के results errors array में merge होते हैं। अगर कोई भी error है → rollback (staging
साफ, `consultant_transactions` untouched)। अगर सब clean है → promotion:
```js
await sequelize.query(
  `INSERT INTO consultant_transactions (consultant_id, batch_name, hours_worked, pay_rate_per_hour, shift_id, start_date, end_date, created_at)
   SELECT s.consultant_id, s.batch_name, s.hours_worked, s.pay_rate_per_hour, sm.id, s.start_date, s.end_date, NOW()
   FROM transaction_import_staging s
   JOIN shift_master sm ON sm.code = s.shift_code
   WHERE s.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
```

**Overlap logic का visual:**
```
Consultant CONS0001 के existing records:      [====2026-06-01====]
नई file की row (fails):                            [==2026-06-01==]     <- overlap ❌
नई file की row (passes):                                        [==06-05..06-07==]  <- no overlap ✅

शर्त जो हर pair पर check होती है:
  new.start <= existing.end  AND  new.end >= existing.start
  (यही शर्त है जो ऊपर की तीनों SQL query में है)
```

---

## Flow 4 — Payroll Calculation

**`POST /v1/payroll/calculate`** (JSON `{ "batchName": "..." }`)

[src/controllers/payroll.controller.js](src/controllers/payroll.controller.js) सीधे
[src/services/payroll.service.js](src/services/payroll.service.js) की `calculatePayroll` को
call करता है — यहाँ कोई staging table नहीं है, क्योंकि transactions पहले से `import` के ज़रिए
committed table में हैं; calculation एक pure aggregation है:

```js
const calculatePayroll = async (batchName) => {
  const txnCount = await ConsultantTransaction.count({ where: { batchName } });
  if (txnCount === 0) throw new ApiError(httpStatus.NOT_FOUND, `No transactions found for batchName '${batchName}'`);

  await sequelize.query(CALCULATE_SQL, { replacements: { batchName } });   // नीचे देखें

  const consultantsProcessed = await PaymentOutput.count({ where: { batchName } });
  return { batchName, transactionsProcessed: txnCount, consultantsProcessed };
};
```

**`CALCULATE_SQL` — पूरी calculation एक ही statement में:**
```sql
INSERT INTO payment_outputs
  (batch_name, consultant_id, full_name, total_hours, gross_amount, tds_amount, net_payable_amount,
   bank_account_number, bank_name, pay_transfer_type, transfer_code, country, generated_at, created_at)
SELECT
  ct.batch_name,
  ct.consultant_id,
  CONCAT(c.first_name, ' ', c.last_name),
  SUM(ct.hours_worked),
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier)                         AS gross_amount,
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (tm.percentage/100)   AS tds_amount,
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (1 - tm.percentage/100) AS net_payable_amount,
  c.bank_account_number, c.bank_name, c.pay_transfer_type, c.transfer_code, c.country, NOW(), NOW()
FROM consultant_transactions ct
JOIN consultants c   ON c.consultant_id = ct.consultant_id
JOIN shift_master sm ON sm.id = ct.shift_id
JOIN tds_master tm   ON tm.id = c.tds_type_id
WHERE ct.batch_name = :batchName
GROUP BY ct.consultant_id, c.first_name, c.last_name, c.bank_account_number,
         c.bank_name, c.pay_transfer_type, c.transfer_code, c.country, tm.percentage
ON DUPLICATE KEY UPDATE
  full_name = VALUES(full_name), total_hours = VALUES(total_hours), ...   -- re-run = safe upsert
```

**Math example (देखा गया actual output से):**
```
CONS0001: 8 hrs SHIFT_1 (multiplier 1.0) @ ₹500/hr  = ₹4000
        + 8 hrs SHIFT_2 (multiplier 1.25) @ ₹500/hr = ₹5000
        gross = ₹9000
        TDS (STANDARD 10%) = ₹900
        net_payable = ₹8100   ✅ matches API response
```

`payment_outputs` पर `UNIQUE(batch_name, consultant_id)` है इसलिए दोबारा calculate करना safe है
(transactions correct करके फिर से चलाने पर पुराना row overwrite होता है, duplicate नहीं बनता)।

---

## Cross-cutting: हर step पर Audit Trail

हर import/calculate call `import_batches` table में एक row छोड़ता है:

```js
// src/services/importBatch.service.js
const startBatch = (batchName, type, totalRows = 0) =>
  ImportBatch.create({ batchName, type, status: 'PROCESSING', totalRows, startedAt: new Date() });

const completeBatch = (batch, { status, successRows = 0, errorRows = 0, errors = [] }) =>
  batch.update({
    status, successRows, errorRows,
    errors: errors.length ? errors.slice(0, MAX_ERRORS_STORED) : null,   // 1000 cap, response कभी truncate नहीं होता
    completedAt: new Date(),
  });
```

## Bugs Found & Fixed During This Task

1. **`import_batches` model पर `updated_at` column missing** — model में `updatedAt: false` था
   पर `createdAt` अभी भी default true था, migration में `created_at` column था ही नहीं। Fix:
   `timestamps: false` (चूंकि `started_at`/`completed_at` पहले से वही काम कर रहे थे)।
2. **MySQL 8.4 में row-alias `ON DUPLICATE KEY UPDATE ... AS new_vals` syntax error** — पुराना
   `VALUES(column)` syntax पर switch किया (deprecated warning आती है पर reliably काम करता है)।
3. **`row` MySQL 8 का reserved keyword है** — SQL में column alias `AS row` से `AS row_num`
   किया गया हर staging query में।
4. **ExcelJS का streaming reader छोटी files पर flaky था** (`entries:'emit'` unused event
   stream की वजह से race condition — कभी-कभी "Cannot read properties of undefined (reading
   'sheets')")। Fix: `src/utils/excelStream.js` में size-based hybrid — 5MB से छोटी files के
   लिए plain (non-streaming) reader, बड़ी files के लिए streaming reader।
5. **Logger calls दो अलग conventions मिला रहे थे** (`logger.error(err, 'msg')` pino-style vs
   winston का असली `logger.error('msg', meta)`) — `src/utils/logger.js` को दोनों order स्वीकार
   करने के लिए normalize किया।
6. **सबसे बड़ा issue — OOM crash at 1.5M rows.** Single-pass डिज़ाइन जो पूरी file के validated
   rows को Node की memory में buffer करता था, 1.5 lakh रो तक ठीक चला पर 15 lakh पर
   "JavaScript heap out of memory" से crash हो गया (मशीन में सिर्फ ~3.9GB RAM है)। इसी वजह से
   staging-table design (Flow 1/3 ऊपर) अपनाया गया — पूरी कहानी `PERFORMANCE.md` में है।
