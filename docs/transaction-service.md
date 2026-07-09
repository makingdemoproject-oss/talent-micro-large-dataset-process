# `src/services/transaction.service.js` — पूरा Code Flow समझाया गया

यह file **work-hour transactions** (एक consultant ने किस shift में, कितने घंटे, किस rate पर, किस date-range में काम किया) को bulk-import करती है। Design pattern `consultant.service.js` जैसा ही है (staging table + set-based SQL), पर यहाँ एक अतिरिक्त और सबसे मुश्किल हिस्सा है: **date-overlap detection**।

पूरी overlap-detection logic का अलग से गहराई से explanation `OVERLAP_PROTECTION.md` में है — यहाँ सिर्फ पूरे function का flow, step-by-step।

---

## डिज़ाइन का मूल विचार (comment से)

> "reading the file once and holding validated rows in Node memory OOM-crashed at real scale on this machine, so validated rows are streamed into a `transaction_import_staging` table in small chunks instead"

यानी यहाँ भी वही समस्या थी जो consultant-import में थी — बड़ी file को पूरा memory में रखना crash करा देता है — तो वही समाधान: staging table + chunk-wise flush।

**Overlap का rule** ("एक consultant के दो date-range आपस में टकरा नहीं सकते") असल में एक **cross-row comparison** है — यानी एक row को समझने के लिए बाकी सारी rows से compare करना पड़ता है। इसे JS के `Map`/loop में करने की बजाय, दो **SQL self-joins** से किया गया — ताकि यह तुलना (comparison) database के अंदर, index के सहारे हो, ना कि application memory में लाखों objects घुमाकर।

---

## Step-by-step Code Flow

```js
const shiftMap = await loadShiftMap();
```
- Shift master (SHIFT_1/2/3, हर एक का pay-multiplier) शुरुआत में एक बार load — जैसे consultant-service में tds/status masters लोड होते हैं। वजह वही: हर row पर अलग DB query से बचना।

```js
const importBatch = await importBatchService.startBatch(batchName, 'TRANSACTION_IMPORT');
const t = await sequelize.transaction();
```
- Audit-record बना, और पूरा import एक ही transaction में — all-or-nothing की गारंटी के लिए (consultant-import जैसा ही पैटर्न)।

```js
for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  totalRows += 1;
  const { error, value } = transactionRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
  if (error) { errors.push(...); continue; }
  if (!shiftMap.has(value.shiftCode)) { errors.push(...); continue; }
  buffer.push({ batchName, rowNumber, consultantId: value.consultantId, hoursWorked: value.hoursWorked, ... });
  if (buffer.length >= config.import.chunkSize) await flush();
}
await flush();
```
- हर row: (1) Joi से validate (hoursWorked positive और max 744 — यानी 31-दिन के महीने में ज़्यादा से ज़्यादा घंटे; startDate/endDate ISO format में; endDate >= startDate), (2) shiftCode की जाँच master table के against। ध्यान दें — **यहाँ consultantId का DB में होना अभी check नहीं हो रहा** (row-by-row) — क्योंकि हर row के लिए DB query करना महंगा है; वह check भी बाद में एक साथ (bulk) होता है।
- सही rows staging table में chunk-wise flush होती हैं — consultant-import जैसा ही pattern, वजह भी वही (memory फ्लैट रखना)।

```js
const [missingConsultants] = await sequelize.query(
  `SELECT s.row_number, s.consultant_id FROM transaction_import_staging s
   LEFT JOIN consultants c ON c.consultant_id = s.consultant_id
   WHERE s.batch_name = :batchName AND c.consultant_id IS NULL`,
);
```
- **Check 1**: staging में जो भी `consultantId` हैं, वो असली `consultants` table में मौजूद हैं या नहीं — `LEFT JOIN` + `WHERE ... IS NULL` का classic pattern "मौजूद नहीं है" पता करने के लिए। एक ही query से पूरे batch के missing IDs मिल जाते हैं।

```js
const [intraBatchOverlaps] = await sequelize.query(
  `SELECT a.row_number, b.row_number AS other_row, a.consultant_id FROM transaction_import_staging a
   JOIN transaction_import_staging b
     ON a.batch_name = b.batch_name AND a.consultant_id = b.consultant_id
    AND a.id < b.id
    AND a.start_date <= b.end_date AND a.end_date >= b.start_date
   WHERE a.batch_name = :batchName`,
);
```
- **Check 2**: उसी file के अंदर, एक ही consultant के दो rows आपस में date-overlap करते हैं या नहीं — staging table को खुद से JOIN करके।
- **`a.id < b.id`** क्यों ज़रूरी है: अगर यह शर्त ना लगाएं, तो हर overlapping pair **दो बार** गिना जाएगा (once a-से-b, once b-से-a की तरह) — क्योंकि JOIN दोनों दिशाओं में match करेगा। `id < id` एक तयशुदा (arbitrary but consistent) क्रम तय कर देता है ताकि हर pair सिर्फ एक बार आए।
- **overlap की शर्त** `a.start_date <= b.end_date AND a.end_date >= b.start_date` — यह standard interval-overlap formula है (पूरी explanation `OVERLAP_PROTECTION.md` में है)।

```js
const [existingOverlaps] = await sequelize.query(
  `SELECT s.row_number, s.consultant_id, t.start_date, t.end_date FROM transaction_import_staging s
   JOIN consultant_transactions t ON t.consultant_id = s.consultant_id
    AND s.start_date <= t.end_date AND s.end_date >= t.start_date
   WHERE s.batch_name = :batchName`,
);
```
- **Check 3**: नई file के rows, पहले से **commit हो चुकी** (असली `consultant_transactions` table की) rows से overlap करते हैं या नहीं। यह ज़रूरी है क्योंकि Check 2 सिर्फ इसी upload की rows को आपस में देखता है — पिछले किसी और upload में सेव हुई transaction से टकराव अलग से चेक करना पड़ता है।

```js
if (errors.length > 0) {
  await t.rollback();
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', ... });
  return { success: false, ... };
}
```
- तीनों checks में से कोई भी error दे, तो **पूरा rollback** — staging rows भी साथ में मिट जाती हैं, असली table में कुछ नहीं पहुँचता। consultant-import जैसा ही all-or-nothing pattern।

```js
await sequelize.query(
  `INSERT INTO consultant_transactions (consultant_id, batch_name, hours_worked, pay_rate_per_hour, shift_id, start_date, end_date, created_at)
   SELECT s.consultant_id, s.batch_name, s.hours_worked, s.pay_rate_per_hour, sm.id, s.start_date, s.end_date, NOW()
   FROM transaction_import_staging s JOIN shift_master sm ON sm.code = s.shift_code
   WHERE s.batch_name = :batchName`,
);
await TransactionImportStaging.destroy({ where: { batchName }, transaction: t });
await t.commit();
```
- कोई error नहीं मिला तो असली insert — एक ही `INSERT...SELECT` statement से, `shift_code` को `shift_id` में बदलते हुए (JOIN से)। फिर staging साफ़, फिर commit — यही final permanent save है।

```js
} catch (err) {
  await t.rollback();
  ...
  throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Import failed while writing to the database. No rows were committed.');
}
```
- कोई अनपेक्षित (unexpected) error आने पर भी rollback — कभी आधा-अधूरा data नहीं बचता।

---

## Timing Log की बात

```js
logger.info({ batchName, totalRows, readMs, dedupeMs, insertMs: Date.now() - insertStart }, 'transaction import timing');
```
- हर import के बाद तीन चरणों का अलग-अलग समय लॉग होता है: **file पढ़ना** (`readMs`), **overlap/missing-consultant checks** (`dedupeMs`), और **असली insert** (`insertMs`)। यह इसलिए ताकि आगे अगर performance की समस्या आए, तो पता चल सके कि तीनों में से कौन सा हिस्सा सबसे धीमा है — बिना इस लॉगिंग के "import धीमा है" जैसी शिकायत को debug करना मुश्किल होता (देखें `PERFORMANCE.md` में असली मापे गए नंबर)।

---

## सार (Summary) — consultant-service से क्या समान, क्या अलग

| | Consultant Import | Transaction Import |
|---|---|---|
| Staging table | ✅ (`consultant_import_staging`) | ✅ (`transaction_import_staging`) |
| Row-level validation | Joi + master-code lookup | Joi + shift-code lookup |
| DB-level bulk check | ID + email duplicate (2 JOINs) | Missing consultant + intra-batch overlap + cross-batch overlap (3 JOINs) |
| असली insert | `INSERT...SELECT` (1 statement) | `INSERT...SELECT` (1 statement) |
| All-or-nothing | ✅ transaction rollback | ✅ transaction rollback |
| अतिरिक्त जटिलता | कोई cross-row तुलना नहीं | date-range overlap — cross-row तुलना ज़रूरी |
