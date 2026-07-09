# Staging Table Flow — `transaction.service.js` के नज़रिए से

यह file सिर्फ एक चीज़ पर फोकस करती है: **staging table में कैसे insert होता है, उससे कैसे fetch/check होता है, और आखिर में असली table में कैसे insert होता है** — पूरा जीवनचक्र (lifecycle), step-by-step, कोड के साथ।

Table का नाम: **`transaction_import_staging`** (temporary/अस्थायी data रखने के लिए)
असली/final table: **`consultant_transactions`** (permanent data)

---

## पूरे flow की तस्वीर (एक नज़र में)

```
Excel File
    │
    ▼
[STEP 1] हर row पढ़ो, validate करो, staging table में INSERT करो (chunk-wise)
    │
    ▼
transaction_import_staging  ◄── अभी सिर्फ यहाँ है, consultant_transactions में कुछ नहीं
    │
    ▼
[STEP 2] staging table से FETCH करके 3 चेक करो (SELECT/JOIN queries)
    │
    ├── गलती मिली? ──► STEP 3a: सब कुछ ROLLBACK (staging भी साफ़, कुछ save नहीं)
    │
    └── सब सही? ──► STEP 3b: staging से पढ़कर consultant_transactions में INSERT करो
                        │
                        ▼
                consultant_transactions ◄── अब यहाँ असली/final data आ गया
                        │
                        ▼
                staging table की rows DELETE कर दो (अब ज़रूरत नहीं)
                        │
                        ▼
                    COMMIT (permanently save)
```

---

## STEP 1 — Staging Table में INSERT (कैसे होता है)

कोड (`bulkImportTransactions` function के अंदर):

```js
let buffer = [];
const flush = async () => {
  if (!buffer.length) return;
  await TransactionImportStaging.bulkCreate(buffer, { transaction: t, validate: false });
  buffer = [];
};

for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  totalRows += 1;
  const { error, value } = transactionRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
  if (error) { errors.push({ row: rowNumber, message: ... }); continue; }
  if (!shiftMap.has(value.shiftCode)) { errors.push({ row: rowNumber, message: ... }); continue; }

  buffer.push({
    batchName,
    rowNumber,
    consultantId: value.consultantId,
    hoursWorked: value.hoursWorked,
    payRatePerHour: value.payRatePerHour,
    shiftCode: value.shiftCode,
    startDate: value.startDate,
    endDate: value.endDate,
  });

  if (buffer.length >= config.import.chunkSize) await flush();
}
await flush(); // बचे हुए आखिरी rows भी staging में डाल दो
```

### यहाँ **कैसे** insert होता है, step-by-step

1. Excel file को **row-by-row स्ट्रीम** किया जाता है (`streamExcelRecords`) — पूरी file एक साथ memory में नहीं आती।
2. हर row पर पहले **Joi validation** (data-type, format सही है या नहीं) और **shiftCode की जाँच** (master table में मौजूद है या नहीं) — ये दोनों checks **row-level** हैं, इनके लिए DB को पूछने की ज़रूरत नहीं (shiftMap पहले से memory में लोड है)।
3. जो row इन दोनों checks में पास हो जाए, वो एक **JS array (`buffer`)** में जमा होती है — अभी तक DB में कुछ नहीं गया।
4. जैसे ही `buffer` में rows की संख्या `config.import.chunkSize` (जैसे 5000) तक पहुँचे, `flush()` चलता है — यह `TransactionImportStaging.bulkCreate(buffer, ...)` से **एक ही SQL statement में उन सारी rows को staging table में insert कर देता है**, फिर `buffer` को खाली (`[]`) कर देता है ताकि अगला batch फिर से भरना शुरू हो सके।
5. यह process file के **आखिरी row तक** चलता रहता है — हर बार buffer भरने पर एक flush, यानी पूरी file के लिए staging table में insert कई छोटे-छोटे batches में होता है, एक बार में नहीं।
6. Loop खत्म होने के बाद एक आखिरी `await flush()` — क्योंकि हो सकता है कि आखिरी कुछ rows chunkSize से कम हों और buffer में अटकी रह गई हों (उदाहरण: 100000 rows, chunkSize 5000 है तो 20 पूरे flush होंगे; पर अगर 100003 rows हैं तो आखिरी 3 rows के लिए यह आखिरी flush ज़रूरी है)।

**क्यों chunk-wise, एक साथ नहीं?** — अगर पूरी file (मान लीजिए 15 लाख rows) को पहले पूरा एक JS array में इकट्ठा करके फिर एक ही `bulkCreate` से डालते, तो वो पूरा array इस मशीन के सीमित RAM (~3.9GB) में नहीं समाता (comment में यह पहले टेस्ट करके देखा गया था — "OOM-crashed"). Chunk-wise insert से Node कभी भी एक chunk (जैसे 5000 rows) से ज़्यादा memory में नहीं रखता।

**`transaction: t`** — यह insert उसी DB-transaction (`t`) के अंदर हो रहा है जो function की शुरुआत में खुला था। मतलब अभी ये rows सिर्फ **इसी transaction के अंदर से दिखती हैं**, बाहर से (या दूसरे concurrent request से) अभी दिखाई नहीं देतीं — जब तक commit ना हो।

**`validate: false`** — Sequelize अपनी तरफ़ से दोबारा validate ना करे, क्योंकि Joi पहले ही कर चुका है — यह डबल-काम बचाता है, insert तेज़ होता है।

---

## STEP 2 — Staging Table से FETCH/CHECK (कैसे होता है)

अब पूरी file staging table में आ चुकी है (उसी transaction के अंदर)। यहाँ से आगे **row-by-row नहीं**, बल्कि पूरे staging table को एक साथ query करके 3 चेक किए जाते हैं — यही असली "staging से fetch करना" वाला हिस्सा है।

### चेक 1 — Missing Consultant (staging से fetch, असली `consultants` table से मिलाकर)

```js
const [missingConsultants] = await sequelize.query(
  `SELECT s.row_number AS row_num, s.consultant_id AS id
   FROM transaction_import_staging s
   LEFT JOIN consultants c ON c.consultant_id = s.consultant_id
   WHERE s.batch_name = :batchName AND c.consultant_id IS NULL`,
  { replacements: { batchName }, transaction: t },
);
```
- यह query staging table (`s`) से हर row **fetch** करती है, और साथ ही (`LEFT JOIN`) उसी `consultant_id` को असली `consultants` table (`c`) में ढूँढती है।
- `LEFT JOIN ... WHERE c.consultant_id IS NULL` का मतलब: "वो rows दो जो staging में तो हैं, पर consultants table में जिनका match नहीं मिला" — यानी वो transaction जिस consultant के नाम पर है, वो consultant सिस्टम में मौजूद ही नहीं।
- यह **एक ही query में पूरे batch** (चाहे 5 rows हों चाहे 1.5 लाख) का जवाब दे देती है — row-by-row अलग से पूछने की ज़रूरत नहीं।

### चेक 2 — Intra-batch Overlap (staging को खुद से fetch करके compare)

```js
const [intraBatchOverlaps] = await sequelize.query(
  `SELECT a.row_number AS row_num, b.row_number AS other_row, a.consultant_id AS id
   FROM transaction_import_staging a
   JOIN transaction_import_staging b
     ON a.batch_name = b.batch_name
    AND a.consultant_id = b.consultant_id
    AND a.id < b.id
    AND a.start_date <= b.end_date AND a.end_date >= b.start_date
   WHERE a.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
```
- यहाँ staging table को **खुद से ही JOIN** किया गया है (`a` और `b` दोनों `transaction_import_staging` ही हैं) — यानी staging table से दो बार fetch हो रहा है, एक-दूसरे से compare करने के लिए।
- मतलब: "उसी file में, उसी consultant के दो अलग rows (`a` और `b`) निकालो जिनकी date-range आपस में टकराती है।"
- `a.id < b.id` — ताकि एक ही जोड़ी (pair) दो बार ना गिने (a-b और b-a दोनों)।

### चेक 3 — Cross-batch Overlap (staging को असली table से fetch करके compare)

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
- यहाँ staging table (`s`) को असली, **पहले से commit हो चुकी** `consultant_transactions` table (`t`) से JOIN करके fetch किया जाता है।
- मतलब: "नई file के rows में से कोई ऐसा है जो किसी consultant के **पहले से DB में सेव** transaction से date-टकराव करता है?"

### तीनों checks के नतीजे इकट्ठा करना

```js
missingConsultants.forEach((r) => errors.push({ row: r.row_num, message: `consultantId '${r.id}' not found` }));
intraBatchOverlaps.forEach((r) => errors.push({ row: r.other_row, message: `Overlapping date range with row ${r.row_num} for consultant '${r.id}'` }));
existingOverlaps.forEach((r) => errors.push({ row: r.row_num, message: `Overlaps an existing transaction (${r.existing_start} to ${r.existing_end}) for consultant '${r.id}'` }));
```
- तीनों queries से जो भी rows मिलीं (fetch हुईं), उनको लूप करके एक common `errors` array में डाल दिया जाता है — साथ में हर एक की असली row-number भी, ताकि user को पता चले किस row में क्या गड़बड़ है।

---

## STEP 3a — अगर कुछ भी गलत मिला: सब कुछ मिटा दो

```js
if (errors.length > 0) {
  await t.rollback();
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', errorRows: errors.length, errors });
  return { success: false, batchName, totalRows, successRows: 0, errorRows: errors.length, errors };
}
```
- `t.rollback()` — पूरा transaction वापस मोड़ दिया जाता है। इसका मतलब **STEP 1 में staging table में जो rows डाली थीं, वो भी वापस मिट जाती हैं** (क्योंकि वो insert भी इसी transaction के अंदर था)। कहीं भी अलग से `DELETE FROM staging` चलाने की ज़रूरत नहीं पड़ती — rollback अपने-आप साफ़ कर देता है।
- असली `consultant_transactions` table को अभी तक हाथ ही नहीं लगाया गया था, इसलिए वहाँ कुछ भी बचा-खुचा (partial) डेटा जाने का सवाल ही नहीं।

---

## STEP 3b — अगर सब सही है: staging से पढ़कर असली table में INSERT

```js
await sequelize.query(
  `INSERT INTO consultant_transactions
     (consultant_id, batch_name, hours_worked, pay_rate_per_hour, shift_id, start_date, end_date, created_at)
   SELECT s.consultant_id, s.batch_name, s.hours_worked, s.pay_rate_per_hour, sm.id, s.start_date, s.end_date, NOW()
   FROM transaction_import_staging s
   JOIN shift_master sm ON sm.id = s.shift_code
   WHERE s.batch_name = :batchName`,
  { replacements: { batchName }, transaction: t },
);
```

यही वो असली जगह है जहाँ **staging से fetch करके, दूसरी असली table में insert** होता है — दोनों काम **एक ही SQL statement** (`INSERT ... SELECT ...`) में:

- **`SELECT` वाला हिस्सा** staging table (`s`) से डेटा **fetch** करता है — साथ ही `shift_master` से JOIN करके `shift_code` (जैसे `"SHIFT_1"`) को उसकी असली numeric `id` में बदल देता है (क्योंकि असली table में `shift_id` (foreign key/number) स्टोर होता है, कोड-string नहीं)।
- **`INSERT INTO ... SELECT ...`** पैटर्न — यह एक ही SQL statement, MySQL को बोलता है "यह SELECT चलाओ, और जो भी rows मिलें, उन्हें सीधे इस दूसरी table में डाल दो" — Node को बीच में rows को fetch करके वापस पास करने की ज़रूरत नहीं (कोई data नेटवर्क से होकर Node में नहीं आता, सीधे DB के अंदर ही एक table से दूसरे में चला जाता है) — यह लाखों rows के लिए बहुत तेज़ तरीका है।
- **`WHERE s.batch_name = :batchName`** — सिर्फ इसी upload/batch की rows उठाओ, staging table में पड़ी किसी और batch की (अगर हों) rows को मत छेड़ो।

```js
await  .destroy({ where: { batchName }, transaction: t });
```
- अब जो rows असली table में जा चुकी हैं, उनकी staging वाली copy की ज़रूरत नहीं — यहाँ **explicitly DELETE** किया जाता है (Sequelize के `.destroy()` built-in method से, राw SQL नहीं — क्योंकि यह एक साधारण single-table delete है)।

```js
await t.commit();
```
- यहीं पर पूरा transaction **permanently** save होता है — staging से delete भी, और असली table में insert भी, दोनों एक साथ स्थायी (permanent) हो जाते हैं। इससे पहले तक दोनों में से कोई भी बदलाव किसी और request को दिखाई नहीं देता था (transaction isolation की वजह से)।

---

## Staging Table आख़िर में खाली क्यों रहती है (हमेशा)

आपने अगर कभी `SELECT * FROM transaction_import_staging` चलाकर देखा हो (import पूरा होने के बाद), तो वो हमेशा खाली (या सिर्फ किसी दूसरे अभी-चल-रहे import की rows वाली) मिलेगी। वजह:

- **Success केस** — STEP 3b में `.destroy()` से rows हटा दी जाती हैं (क्योंकि असली table में जा चुकी हैं)।
- **Failure केस** — STEP 3a में `t.rollback()` से rows अपने-आप वापस मिट जाती हैं (क्योंकि transaction ने उन्हें कभी permanent नहीं होने दिया)।

तो staging table हमेशा सिर्फ **एक अस्थायी पड़ाव (temporary stop)** है — file से लेकर असली table तक पहुँचने के बीच का रास्ता, स्थायी घर नहीं।

---

## एक पंक्ति में पूरा सार

> **staging table में डेटा डालो (chunk-wise) → उसी staging table से/उस पर आधारित होकर validation-queries चलाओ (fetch करके तीन तरह की गलतियाँ ढूँढो) → कोई गलती हो तो rollback से सब मिटा दो → कोई गलती ना हो तो staging से पढ़कर एक ही `INSERT...SELECT` से असली table में डाल दो, फिर staging खाली कर दो, फिर commit कर दो।**

यह पूरा pattern **classic ETL (Extract → Transform → Load) with a staging area** कहलाता है — जब data इतना बड़ा हो कि application की memory में आराम से ना समाए, तो एक temporary DB table को "workspace" की तरह इस्तेमाल किया जाता है, और भारी काम (comparison, aggregation, join) database के अंदर ही, SQL के ज़रिए किया जाता है।
