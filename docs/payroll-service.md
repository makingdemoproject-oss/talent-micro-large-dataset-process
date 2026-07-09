# `src/services/payroll.service.js` — पूरा Code Flow समझाया गया

यह file transaction-batch से हर consultant की **final payable amount** (gross, TDS, net) calculate करके `payment_outputs` table में लिखती है — यही वह output है जो असल में bank-transfer file बनाने के काम आता है।

---

## डिज़ाइन का मूल विचार

```
Deliberately a single set-based INSERT ... SELECT ... GROUP BY - the aggregation
(SUM of hours * rate * shift multiplier, TDS split) runs entirely inside MySQL.
Pulling millions of transaction rows into Node to sum them in JS would be both
slower and memory-hungry; the database engine is built for this.
```

अगर हम MySQL से सारी raw transaction rows खींचकर Node में लाकर `for` loop से जोड़ते (SUM करते), तो: (1) नेटवर्क पर लाखों rows ट्रांसफर होतीं (धीमा), (2) उन्हें JS objects में रखने पर memory भारी पड़ती, (3) SUM/GROUP जैसा काम खुद से दोबारा लिखना पड़ता जो MySQL पहले से बहुत optimized तरीके से करता है। इसलिए **पूरी calculation एक ही SQL query में**, DB इंजन के अंदर ही होती है — Node सिर्फ query भेजता है और नतीजा (सिर्फ consultant-count जितनी rows, हर raw transaction नहीं) वापस पाता है।

---

## मुख्य SQL Query — भाग-दर-भाग समझें

```sql
INSERT INTO payment_outputs
  (batch_name, consultant_id, full_name, total_hours, gross_amount, tds_amount, net_payable_amount,
   bank_account_number, bank_name, pay_transfer_type, transfer_code, country, generated_at, created_at)
SELECT
  ct.batch_name,
  ct.consultant_id,
  CONCAT(c.first_name, ' ', c.last_name)                                   AS full_name,
  SUM(ct.hours_worked)                                                     AS total_hours,
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier)          AS gross_amount,
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (tm.percentage / 100) AS tds_amount,
  SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (1 - tm.percentage / 100) AS net_payable_amount,
  c.bank_account_number, c.bank_name, c.pay_transfer_type, c.transfer_code, c.country,
  NOW(), NOW()
FROM consultant_transactions ct
JOIN consultants c   ON c.consultant_id = ct.consultant_id
JOIN shift_master sm ON sm.id = ct.shift_id
JOIN tds_master tm   ON tm.id = c.tds_type_id
WHERE ct.batch_name = :batchName
GROUP BY ct.consultant_id, c.first_name, c.last_name, c.bank_account_number,
         c.bank_name, c.pay_transfer_type, c.transfer_code, c.country, tm.percentage
ON DUPLICATE KEY UPDATE ...
```

### हर हिस्से का मतलब

- **4 JOINs** — एक transaction row से पूरा payment-output row बनाने के लिए 4 tables का data चाहिए: `consultant_transactions` (hours/rate), `consultants` (नाम/bank details), `shift_master` (pay multiplier — यानी shift 2/3 में ज़्यादा pay मिलता है तो), `tds_master` (टैक्स प्रतिशत)। यह सब एक ही query में जोड़ना (join करना) database की सबसे बुनियादी ताकत है — इसे बार-बार अलग-अलग queries में तोड़ने से सिर्फ धीमापन आता।
- **`SUM(hours_worked * pay_rate_per_hour * pay_multiplier)`** — gross amount का फॉर्मूला: घंटे × rate × shift-multiplier, फिर पूरे batch में उस consultant के सारे transactions पर जोड़ (SUM) दो। मतलब अगर किसी consultant के 3 transactions हैं (अलग-अलग shifts में), तीनों का पैसा जोड़कर एक ही final amount बनता है।
- **`tds_amount` और `net_payable_amount`** दोनों को अलग से **दोबारा** `SUM(...)` से calculate किया गया है (सिर्फ gross_amount को refer करने की बजाय) — क्योंकि SQL में एक ही SELECT statement के अंदर एक column का alias (`gross_amount`) दूसरे column के expression में सीधे इस्तेमाल नहीं हो सकता (MySQL इसकी इजाज़त नहीं देता), इसलिए पूरा expression दोहराना पड़ा। यह ज़रूरी दोहराव है, गलती नहीं।
- **`GROUP BY` में इतने सारे columns क्यों** (`consultant_id, first_name, last_name, bank_account_number, ...`) — MySQL के `ONLY_FULL_GROUP_BY` mode के तहत, SELECT में जो भी non-aggregate column (जो SUM/COUNT के अंदर नहीं है) हो, वो GROUP BY में भी होना चाहिए। चूँकि हर consultant के लिए नाम/bank-details एक ही रहते हैं (वो transaction के हिसाब से नहीं बदलते), इन्हें GROUP BY में डालना सुरक्षित है — group के अंदर हर row पर यह values same होंगी, कोई ambiguity नहीं।

### `ON DUPLICATE KEY UPDATE` — Idempotency (दोबारा चलाने पर safe)

```
Re-running calculation for the same batchName is idempotent - the unique key on
(batch_name, consultant_id) turns the second run into an UPDATE...
```

- `payment_outputs` table पर `(batch_name, consultant_id)` का **unique composite index** है (migration में देखें)। इसलिए अगर एक ही batchName पर payroll-calculate **दोबारा** चलाएं (मान लीजिए transactions में सुधार करने के बाद फिर से calculate किया), तो MySQL को पहले से मौजूद row मिल जाएगी और वह नई `INSERT` की बजाय **`UPDATE`** कर देगा (`ON DUPLICATE KEY UPDATE` clause की वजह से)।
- इससे fayda यह है कि agar कोई गलती से calculate API दो बार call कर दे (double-click, network retry वगैरह), तो duplicate rows नहीं बनेंगी, ना ही गलत/पुराना data रह जाएगा — नया calculation पुराने को साफ़-साफ़ overwrite कर देगा।

---

## Function Flow — `calculatePayroll(batchName)`

```js
const txnCount = await ConsultantTransaction.count({ where: { batchName } });
if (txnCount === 0) {
  throw new ApiError(httpStatus.NOT_FOUND, `No transactions found for batchName '${batchName}'`);
}
```
- सबसे पहले चेक — क्या इस `batchName` का कोई transaction है भी? अगर नहीं, तो सीधे `404` लौटाओ — बेकार में भारी SQL query (JOIN+GROUP BY) मत चलाओ जो वैसे भी 0 rows लौटाएगी।
- यहाँ `.count()` — Sequelize का built-in method — इस्तेमाल हुआ क्योंकि यह एक साधारण single-table count है, राw SQL की ज़रूरत नहीं।

```js
const importBatch = await importBatchService.startBatch(batchName, 'PAYROLL_CALCULATION', txnCount);
try {
  await sequelize.query(CALCULATE_SQL, { replacements: { batchName } });
} catch (err) {
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', errors: [{ row: 0, message: err.message }] });
  throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, `Payroll calculation failed: ${err.message}`);
}
```
- Audit-record बनाकर मुख्य SQL चलाया। ध्यान दें — यह import-services जैसा multi-step transaction नहीं है; यहाँ **एक ही SQL statement** पूरा काम करता है (INSERT...SELECT...GROUP BY अपने-आप में atomic operation है), इसलिए अलग से `sequelize.transaction()` शुरू करने की ज़रूरत नहीं पड़ी।

```js
const consultantsProcessed = await PaymentOutput.count({ where: { batchName } });
await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows: consultantsProcessed });
return { batchName, transactionsProcessed: txnCount, consultantsProcessed };
```
- कितने consultants के लिए output बना (transactions की गिनती से अलग — क्योंकि कई transactions एक ही consultant के लिए हो सकते हैं) — यह अलग से गिनकर audit-record में और response में दोनों जगह भेजा गया।

---

## `getPayrollOutput(batchName, { page, limit })`

```js
const offset = (page - 1) * limit;
const { rows, count } = await PaymentOutput.findAndCountAll({
  where: { batchName },
  order: [['consultantId', 'ASC']],
  limit,
  offset,
});
```
- यह सिर्फ पहले से calculate हो चुके output को **pagination के साथ** दिखाने के लिए है — अगर किसी batch में हज़ारों consultants हैं, तो सारे एक साथ ना भेजकर page-by-page (जैसे `page=1&limit=100`) भेजे जाते हैं — response का size काबू में रहता है, network पर हल्का रहता है।
- **`findAndCountAll`** (Sequelize built-in) — एक ही कॉल में दोनों चीज़ें मिल जाती हैं: current page की rows (`rows`), और कुल कितनी rows हैं (`count`, pagination UI में "Page 1 of N" दिखाने के लिए ज़रूरी)।
- **`order: [['consultantId', 'ASC']]`** — बिना order के, हर बार अलग क्रम में rows आ सकती हैं (MySQL कोई डिफ़ॉल्ट क्रम guarantee नहीं करता) — यह pagination को अस्थिर (unstable) बना सकता है (एक ही row page 1 और page 2 दोनों पर आ सकती है, या कोई row छूट सकती है)। Fixed order से यह समस्या नहीं आती।

---

## सार (Summary)

| सवाल | जवाब |
|---|---|
| Calculation कहाँ होती है? | पूरी तरह MySQL के अंदर (एक ही `INSERT...SELECT...GROUP BY`) |
| दोबारा चलाना safe है? | हाँ — unique key + `ON DUPLICATE KEY UPDATE` की वजह से idempotent |
| Transaction (DB) की ज़रूरत क्यों नहीं पड़ी यहाँ? | क्योंकि पूरा काम एक ही atomic SQL statement में हो जाता है |
| Output कैसे मिलता है? | Paginated (`findAndCountAll`), ताकि बड़े batches का response भी हल्का रहे |
