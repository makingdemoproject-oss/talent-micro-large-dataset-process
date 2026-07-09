# `src/services/consultant.service.js` — पूरा Code Flow समझाया गया

यह file दो काम करती है: **consultants को bulk-import करना** (`bulkImportConsultants`) और **consultants को bulk-inactivate करना** (`bulkInactivateConsultants`)। दोनों का contract एक जैसा है — **all-or-nothing**: अगर file में एक भी गलत row है, तो पूरी file reject होगी, आधा-अधूरा data कभी save नहीं होगा।

---

## भाग 1: `findExistingConsultantIds(ids)`

```js
const findExistingConsultantIds = async (ids) => {
  const chunks = chunk(ids, config.import.dedupeChunkSize);
  const results = await asyncPool(DEDUPE_CONCURRENCY, chunks, (idsChunk) =>
    Consultant.findAll({ where: { consultantId: idsChunk }, attributes: ['consultantId'], raw: true }),
  );
  return results.flat().map((r) => r.consultantId);
};
```

### क्या करता है
दिए गए `consultantId`s में से जो पहले से DB में मौजूद हैं, वो लौटाता है।

### क्यों ऐसे लिखा

- **`chunk(ids, ...)`** — अगर एक साथ 1 लाख या 15 लाख IDs को `WHERE consultantId IN (...)` में डाल दें, तो MySQL query बहुत भारी हो जाएगी (query parser + memory + index lookup सब पर असर)। इसलिए IDs को छोटे-छोटे टुकड़ों (chunks) में बाँटा जाता है — हर chunk का साइज़ `config.import.dedupeChunkSize` से तय होता है।
- **`asyncPool(DEDUPE_CONCURRENCY, ...)`** — हर chunk के लिए अलग-अलग एक-एक करके (sequentially) query चलाना धीमा होगा (network round-trip हर बार)। इसलिए एक साथ ज़्यादा से ज़्यादा `DEDUPE_CONCURRENCY` (= 8) queries parallel में चलती हैं — ना बहुत धीमा (sequential), ना बहुत तेज़ (सारी एक साथ, जिससे DB connection pool खत्म हो जाए)। यह एक balance है।
- **`raw: true`** — Sequelize हर row को एक भारी "Model instance" (getter/setter वाला object) बनाकर लौटाता है by default। यहाँ सिर्फ `consultantId` चाहिए, इसलिए `raw: true` से plain JS objects मिलते हैं — तेज़ भी, कम memory भी।
- यह function सिर्फ **Inactivate API** में इस्तेमाल होता है (Import API में नहीं) क्योंकि inactivate की file में सिर्फ एक column (`consultantId`) होता है — चाहे 15 लाख rows हों, सिर्फ IDs की list भी हल्की रहती है (~20-30MB), इसलिए staging table जैसी भारी मशीनरी की ज़रूरत नहीं पड़ती।

---

## भाग 2: `bulkImportConsultants(filePath, batchName)` — सबसे मुख्य function

### डिज़ाइन की कहानी (क्यों staging table वाला approach चुना गया)

Comment में लिखा है कि असल में **3 डिज़ाइन try किए गए** थे, असली hardware पर test करके:

1. **Two-pass streaming** (file को 2 बार पढ़ना — पहले सिर्फ validate करने के लिए, फिर insert करने के लिए) — memory तो फ्लैट रहती है, पर बहुत धीमी। क्यों? क्योंकि profiling में पता चला कि ExcelJS का XLSX parsing ही सबसे भारी काम है (Joi validation या MySQL insert नहीं) — हर row पढ़ने में ~130 microsecond लगते हैं। file को 2 बार पढ़ने का मतलब है यह cost 2 बार चुकानी — 15 लाख rows पर ~939 सेकंड (16 मिनट) लग गए।
2. **Single-pass, सब कुछ JS memory में रखना** — तेज़ था (parsing सिर्फ एक बार), पर 15 लाख rows पर इस machine के सिर्फ ~3.9GB RAM पर **"JavaScript heap out of memory"** crash हो गया।
3. **यह वाला (final) approach** — file को **एक ही बार** पढ़ो (single-pass की स्पीड), पर हर validated row को तुरंत एक छोटे fixed-size buffer में डालो और भर जाने पर एक `consultant_import_staging` table में flush (लिख) दो। इस तरह Node कभी भी एक chunk से ज़्यादा rows को memory में नहीं रखता — memory फ्लैट रहती है, पर file सिर्फ एक बार पढ़ी जाती है। सिर्फ एक चीज़ पूरी import भर के लिए memory में रहती है: duplicate पकड़ने के लिए ID-strings का एक `Set` — 15 लाख rows पर भी वो सिर्फ ~20-30MB का होता है, सस्ता है।

इसके बाद **duplicate check** और **असली insert**, दोनों single SQL statements (`JOIN` / `INSERT...SELECT`) के ज़रिए staging table पर होते हैं — यह standard ETL (Extract-Transform-Load) पैटर्न है जब data application memory में आराम से नहीं समाता।

### Step-by-step Code Flow

```js
const [tdsMap, statusMap] = await Promise.all([loadTdsMap(), loadStatusMap()]);
```
- TDS और Status की master tables (हर एक में सिर्फ 3-4 rows) को **शुरुआत में एक बार** पूरा load कर लिया — `Map` में, ताकि आगे हर row के लिए `tdsTypeCode` valid है या नहीं, ये DB को दोबारा पूछे बिना, सिर्फ `.has()` से पता चल जाए। अगर यह हर row के लिए अलग से DB query करते, तो 15 लाख rows पर 15 लाख extra queries लग जातीं — बहुत महंगा।
- `Promise.all` — दोनों masters independent हैं, इसलिए parallel में load हुए, sequential में नहीं।

```js
const importBatch = await importBatchService.startBatch(batchName, 'CONSULTANT_IMPORT');
```
- Import शुरू होते ही एक **audit record** बनता है (`import_batches` table में, status = `PROCESSING`) — ताकि बाद में देख सकें कि कौन सा batch कब शुरू हुआ, कितनी rows थीं, कामयाब हुआ या fail।

```js
const t = await sequelize.transaction();
```
- पूरा import (पढ़ना + staging + duplicate-check + असली insert) **एक ही DB transaction** के अंदर होता है। मतलब — अगर कहीं भी कुछ गलत हुआ, पूरा `ROLLBACK` हो जाएगा, कुछ भी आधा-अधूरा save नहीं होगा (all-or-nothing की गारंटी यहीं से आती है)।

```js
for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  totalRows += 1;
  const { error, value } = consultantRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
  if (error) { errors.push(...); continue; }
  if (!tdsMap.has(value.tdsTypeCode)) { errors.push(...); continue; }
  if (seenIds.has(value.consultantId)) { errors.push(...); continue; }
  if (seenEmails.has(value.email)) { errors.push(...); continue; }
  ...
  buffer.push({...});
  if (buffer.length >= config.import.chunkSize) await flush();
}
```
- **`streamExcelRecords`** file को row-by-row stream करता है (पूरी file एक साथ memory में नहीं आती — देखें `docs/excel-stream.md` जैसी अलग file नहीं है अभी, पर संक्षेप में: बड़ी files के लिए ExcelJS का streaming reader इस्तेमाल होता है)। 
- **`abortEarly: false`** — Joi को बोला गया कि एक row में जितनी भी गलतियाँ हों, **सभी** एक साथ बताओ, सिर्फ पहली नहीं। इससे user को एक ही बार में file ठीक करने का मौका मिलता है, बार-बार अपलोड करके एक-एक error ढूंढना नहीं पड़ता।
- **`stripUnknown: true`** — Excel में अगर कोई extra column आ जाए (गलती से), उसे चुपचाप हटा दो, error मत दो — क्योंकि वो हमारे लिए अप्रासंगिक (irrelevant) है।
- **चार तरह की गलतियाँ यहीं पकड़ी जाती हैं**: (1) Joi schema fail (जैसे गलत email format), (2) अनजान `tdsTypeCode`, (3) उसी file के अंदर duplicate `consultantId`, (4) उसी file के अंदर duplicate `email`। ध्यान दें — **DB के against duplicate अभी नहीं check हुआ**, सिर्फ इसी file के अंदर। DB-level check बाद में एक साथ (bulk) होता है, row-by-row नहीं — क्योंकि हर row के लिए अलग DB query करना बहुत महंगा पड़ता।
- **`seenIds` / `seenEmails` (JS `Set`)** — सिर्फ इसी file के अंदर duplicate पकड़ने के लिए; `Set.has()` की speed O(1) है, इसलिए 15 लाख rows पर भी तेज़ रहता है।
- जब buffer भर जाए (`config.import.chunkSize` rows), तुरंत staging table में `flush()` कर दो — memory में जमा मत होने दो।

```js
const flush = async () => {
  if (!buffer.length) return;
  await ConsultantImportStaging.bulkCreate(buffer, { transaction: t, validate: false });
  buffer = [];
};
```
- **`validate: false`** — Sequelize की अपनी validation दोबारा मत चलाओ, क्योंकि Joi से पहले ही validate हो चुका है — यह दोहरा काम बचाता है, इंसर्ट तेज़ होता है।
- **`bulkCreate`** (Sequelize का built-in bulk-insert method) — एक-एक करके `.create()` कॉल करने की बजाय, एक ही SQL स्टेटमेंट में कई rows insert होती हैं — बहुत तेज़।

```js
const [dupIdRows] = await sequelize.query(`SELECT ... FROM consultant_import_staging s JOIN consultants c ON c.consultant_id = s.consultant_id ...`);
const [dupEmailRows] = await sequelize.query(`... JOIN consultants c ON c.email = s.email ...`);
```
- अब पूरी file staging table में है। यहीं पर **DB-level duplicate check** होता है — पर एक-एक row के लिए अलग query नहीं, बल्कि **एक ही JOIN query** से पूरे batch का पता चल जाता है कि कौन-कौन सी rows पहले से DB में मौजूद हैं (id से टकराव, email से टकराव)। यह वही जगह है जहाँ raw `sequelize.query` इस्तेमाल हुआ है — क्योंकि यह cross-table set-based operation है, जो Sequelize का कोई built-in `find*` method सीधे नहीं कर सकता।

```js
if (errors.length > 0) {
  await t.rollback();
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', ... });
  return { success: false, ... };
}
```
- अगर कोई भी error मिला (चाहे Joi से, चाहे duplicate-check से) — **पूरा transaction rollback**। इससे staging table में डाली गई rows भी अपने-आप मिट जाती हैं (क्योंकि वो भी उसी transaction के अंदर insert हुई थीं)। कुछ भी असली `consultants` table में नहीं पहुँचता।

```js
await sequelize.query(`INSERT INTO consultants (...) SELECT ... FROM consultant_import_staging s JOIN tds_master tm ON tm.code = s.tds_type_code JOIN status_master sm ON sm.code = s.status_code WHERE s.batch_name = :batchName`);
await ConsultantImportStaging.destroy({ where: { batchName }, transaction: t });
await t.commit();
```
- अगर कोई error नहीं मिला — असली `INSERT` एक ही `INSERT...SELECT` statement से होता है (staging table से data खींचकर, tds/status codes को उनकी numeric ID में बदलकर) — यह पूरे batch के लिए **एक ही SQL call** है, चाहे 5 rows हों या 15 लाख।
- फिर staging table की rows को हटा दिया (`.destroy()`) — क्योंकि वो सिर्फ temporary थीं, अब उनकी ज़रूरत नहीं।
- आख़िर में `t.commit()` — यहीं पर असली data permanently DB में save होता है।

```js
} catch (err) {
  await t.rollback();
  ...
  throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Import failed while writing to the database. No rows were committed.');
}
```
- अगर बीच में कोई unexpected error आया (जैसे DB connection टूट गई) — यहाँ भी rollback होकर कुछ भी आधा-अधूरा save नहीं होने दिया जाता। Error message user को साफ़ बताता है कि कुछ भी save नहीं हुआ (confusion नहीं होने देता)।

---

## भाग 3: `bulkInactivateConsultants(filePath, batchName)`

### क्यों यह Import से अलग/सरल तरीके से लिखा

Import वाली file में 15+ columns हो सकते हैं (नाम, email, bank details...) और नई rows हैं। Inactivate वाली file में सिर्फ **एक column** (`consultantId`) होता है, और कोई नई row नहीं बन रही — सिर्फ existing rows का status बदलना है। इसलिए staging table जैसी भारी मशीनरी यहाँ ज़रूरी नहीं — सिर्फ IDs की list ही काफी हल्की है (comment में लिखा है: "A single-column ID list is tiny even at large row counts")।

```js
for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
  ...
  if (!seenIds.has(value.consultantId)) {
    seenIds.set(value.consultantId, rowNumber);
  }
}
```
- यहाँ `Set` नहीं, **`Map`** इस्तेमाल हुआ है (`consultantId -> rowNumber`) — क्योंकि अगर बाद में किसी ID के "not found" होने का error देना हो, तो उसका असली row-number भी याद रखना पड़ता है, सिर्फ मौजूद होना काफी नहीं।

```js
if (seenIds.size > 0) {
  const existingIds = new Set(await findExistingConsultantIds([...seenIds.keys()]));
  seenIds.forEach((rowNumber, id) => {
    if (!existingIds.has(id)) {
      errors.push({ row: rowNumber, message: `consultantId '${id}' not found` });
    }
  });
}
```
- **एक ही बार** में सारे IDs का DB-existence चेक (`findExistingConsultantIds` — वही function जो भाग-1 में देखा) — हर ID के लिए अलग query नहीं।

```js
const idChunks = chunk(ids, config.import.chunkSize);
const t = await sequelize.transaction();
try {
  for (const idsChunk of idChunks) {
    await Consultant.update({ statusId: inactiveStatusId }, { where: { consultantId: idsChunk }, transaction: t });
  }
  await t.commit();
} catch (err) { await t.rollback(); ... }
```
- असली update chunks में होता है (एक बार में सारे लाखों IDs को `WHERE IN (...)` में डालना भारी पड़ेगा), पर सभी chunks **एक ही transaction** के अंदर — बीच में कोई chunk fail हुआ तो सब rollback, आधा-अधूरा update नहीं रहेगा।
- यहाँ raw SQL नहीं, Sequelize का built-in `.update()` method इस्तेमाल हुआ — क्योंकि यह एक साधारण row-level update है, कोई cross-table JOIN नहीं चाहिए।

---

## सार (Summary) — डिज़ाइन के पीछे की सोच

| समस्या | समाधान | क्यों |
|---|---|---|
| बड़ी file पढ़ने पर memory crash | Staging table + chunk-wise flush | file एक बार पढ़ी जाए, memory फ्लैट रहे |
| हर row के लिए अलग DB query महंगी | Master tables को शुरुआत में `Map` में लोड करना | O(1) lookup, कोई extra round-trip नहीं |
| Duplicate check लाखों rows पर धीमा | Set-based SQL JOIN (staging बनाम असली table) | पूरे batch का एक ही query में जवाब |
| Partial/आधा-अधूरा data का खतरा | पूरा operation एक DB transaction में | error आने पर पूरा rollback, all-or-nothing |
| User को बार-बार अपलोड करना पड़े | `abortEarly: false` + सभी errors इकट्ठा करना | एक ही बार में सारी गलतियाँ पता चल जाएँ |
