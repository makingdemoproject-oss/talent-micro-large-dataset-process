# `src/services/importBatch.service.js` — पूरा Code Flow समझाया गया

यह सबसे छोटी service file है, पर बाकी तीनों services (consultant, transaction, payroll) इसी पर निर्भर करती हैं — यह **audit trail / history** बनाने का काम करती है।

---

## यह क्यों बनाई गई (Why)

तीनों bulk-operations (consultant import, transaction import, payroll calculate) लंबी चलने वाली, बड़े पैमाने की operations हैं। अगर कोई operation fail हो जाए, धीमी चले, या किसी को यह पूछना हो "पिछले हफ़्ते जो batch अपलोड हुआ था उसका क्या हुआ था?" — तो एक जगह record होना चाहिए। `import_batches` table यही काम करती है: हर bulk-operation का एक **स्नैपशॉट** — कब शुरू हुई, कब खत्म हुई, कितनी rows थीं, कितनी सफल/असफल हुईं, और असफल हुई तो किन errors की वजह से।

अगर यह tracking ना होती, तो production में किसी import के fail होने पर सिर्फ server logs खंगालने पड़ते (जो समय के साथ rotate/delete हो जाते हैं) — DB में structured record होना डिबगिंग और audit दोनों के लिए बेहतर है।

---

## Code Flow

```js
const MAX_ERRORS_STORED = 1000;
```
- अगर किसी import में 15 लाख rows में से 5 लाख rows में error हो (worst case), तो सारे 5 लाख errors को DB के एक JSON column में ठूँसना ना तो व्यावहारिक है, ना ज़रूरी। **1000 की सीमा** — शुरुआती 1000 errors दिखाना user को समस्या समझने और पैटर्न पहचानने के लिए काफी है (जैसे "ओह, शायद पूरी file में `email` column की जगह `Email` लिखा है")। पूरे 5 लाख errors DB में रखना बेवजह disk/memory खर्च होता।

```js
const startBatch = async (batchName, type, totalRows = 0) =>
  ImportBatch.create({ batchName, type, status: 'PROCESSING', totalRows, startedAt: new Date() });
```
- हर bulk-operation शुरू होते ही एक row बनती है, status = `PROCESSING`। `type` से पता चलता है कि यह कौन सी operation है — `CONSULTANT_IMPORT`, `CONSULTANT_INACTIVATE`, `TRANSACTION_IMPORT`, या `PAYROLL_CALCULATION` (चारों services इसे अपने-अपने नाम से बुलाती हैं)।
- **`totalRows = 0` default** — क्योंकि consultant/transaction import के शुरू में, file अभी पढ़ी नहीं गई है, इसलिए totalRows पता ही नहीं होता (streaming से पढ़ रहे हैं, पूरी गिनती अंत में मिलेगी)। पर payroll-calculation में transaction-count पहले से पता है (चूँकि वह किसी file को नहीं, DB की मौजूदा rows को पढ़ती है), इसलिए वहाँ शुरुआत में ही `txnCount` पास कर दिया जाता है।
- **`Consultant.create`** (Sequelize built-in) — यह एक साधारण single-row insert है, इसलिए raw SQL की कोई ज़रूरत नहीं।

```js
const completeBatch = async (batch, { status, successRows = 0, errorRows = 0, errors = [] }) =>
  batch.update({
    status,
    successRows,
    errorRows,
    errors: errors.length ? errors.slice(0, MAX_ERRORS_STORED) : null,
    completedAt: new Date(),
  });
```
- Operation खत्म होने पर (चाहे success हो, चाहे fail) उसी row को **update** किया जाता है — नई row नहीं बनती। एक `batchName` = एक `import_batches` row, शुरू से अंत तक।
- **`errors.slice(0, MAX_ERRORS_STORED)`** — यहीं वो 1000 की सीमा लागू होती है। ध्यान दें — यह सिर्फ **DB में स्टोर होने वाले** errors को सीमित करता है; API के response में (जो user को तुरंत वापस मिलता है) सारे errors पूरे जाते हैं, चाहे कितने भी हों — सिर्फ history/audit के लिए सीमा है, तुरंत मिलने वाले जवाब के लिए नहीं।
- **`errors: errors.length ? ... : null`** — अगर कोई error ही नहीं है (batch सफल रहा), तो column में खाली array `[]` नहीं, `null` रखा — DB में यह ज़्यादा साफ़ representation है ("कोई error कॉलम नहीं भरा" बनाम "एक खाली सूची भरी")।
- **`batch.update(...)`** — यहाँ `batch` वह Sequelize model-instance है जो `startBatch` से मिला था; `.update()` उसी row को अपडेट करता है, पहचान (WHERE id = ...) अपने-आप उस instance से जुड़ी होती है — कहीं भी manually ID track करने की ज़रूरत नहीं पड़ती।

---

## बाकी services इसे कैसे इस्तेमाल करती हैं (पैटर्न)

हर bulk-operation में यह pattern दोहराया जाता है:

```js
const importBatch = await importBatchService.startBatch(batchName, 'SOME_TYPE');
try {
  // ... असली काम (import/calculate) ...
  await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows, errorRows: 0 });
} catch (err) {
  await importBatchService.completeBatch(importBatch, { status: 'FAILED', errors: [...] });
  throw ...;
}
```

- यानी हर operation, चाहे सफल हो चाहे असफल, **हमेशा** `completeBatch` को कॉल करके अपनी अंतिम स्थिति दर्ज करती है — कभी भी कोई batch हमेशा के लिए `PROCESSING` स्थिति में अटका नहीं रहता (जब तक कि पूरा Node process ही क्रैश ना हो जाए, जो एक अलग/दुर्लभ स्थिति है)।

---

## सार (Summary)

| सवाल | जवाब |
|---|---|
| यह किस लिए है? | हर bulk-operation का audit trail — कब, क्या, कितना सफल/असफल |
| क्यों सारे errors DB में नहीं रखे? | 1000 की सीमा — history के लिए काफी, disk-खर्च कम |
| API response में errors कट जाते हैं क्या? | नहीं — तुरंत response में पूरे मिलते हैं, सिर्फ DB-storage सीमित है |
| एक ही row update होती है या नई बनती है हर बार? | एक ही row — `startBatch` में बनती है, `completeBatch` में उसी को update किया जाता है |
