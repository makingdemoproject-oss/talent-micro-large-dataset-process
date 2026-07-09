# Sample Data Files

All paths below are relative to the project root (`D:\talent-micro-project`). Use these to try
each API in Postman/Swagger/curl without generating your own data first.

## 1. Smoke-test files (small, one per API happy/error path)

| File | API | Content | Expected Result |
|---|---|---|---|
| `sample-data/smoke-consultants-clean.xlsx` | `POST /v1/consultants/import` | 5 valid consultants (CONS0001-CONS0005) | 200, all 5 imported |
| `sample-data/smoke-consultants-with-error.xlsx` | `POST /v1/consultants/import` | 6 rows - one in-file duplicate consultantId, rest collide with IDs/emails already in the DB (run after the clean file above) | 422, every row reported, nothing saved |
| `sample-data/smoke-inactivate.xlsx` | `POST /v1/consultants/inactivate` | 2 consultantIds that exist after the clean import | 200, both set to INACTIVE |
| `sample-data/smoke-transactions-clean.xlsx` | `POST /v1/transactions/import` | 3 valid transactions | 200, all 3 imported |
| `sample-data/smoke-transactions-overlap.xlsx` | `POST /v1/transactions/import` | 1 row whose date range overlaps a transaction already committed for that consultant | 422, overlap error |

## 2. Edge-case files (added while testing corner cases found during code review)

| File | Purpose | Expected Result |
|---|---|---|
| `sample-data/test-inactivate-missing.xlsx` | Inactivate a consultantId that doesn't exist (CONS9999) | 422, "not found" |
| `sample-data/test-intrabatch-overlap.xlsx` | Two rows in the *same* file, same consultant, overlapping dates (neither is committed yet) | 422, intra-batch overlap error |
| `sample-data/test-missing-consultant.xlsx` | Transaction row referencing a consultantId that was never imported | 422, "not found" |
| `sample-data/test-real-date-cells.xlsx` | Real Excel date-typed cells instead of text strings (how most non-technical users actually fill dates) | 200, date parsed and stored correctly |

## 3. Large generated files (used for the performance measurements in PERFORMANCE.md)

| File | Size | Regenerate with |
|---|---|---|
| `sample-data/consultants-100000.xlsx` | ~9.4 MB, 1,00,000 consultants | `node scripts/generateConsultants.js 100000` |
| `sample-data/transactions-2026-06.xlsx` | ~5.3 MB, ~1,50,000 transactions for June 2026 | `node scripts/generateTransactions.js` |

## Recommended order to try the APIs end-to-end

1. `Import Consultants` - `sample-data/smoke-consultants-clean.xlsx`
2. `Import Transactions` - `sample-data/smoke-transactions-clean.xlsx`
3. `Calculate Payroll` - JSON body only, no file, `batchName` = the one used in step 2
4. `Get Payroll Output` - no file, GET request

`Inactivate Consultants` is independent - run it any time after step 1, against consultantIds
from the batch you just imported.

## No file needed

| Request | Type |
|---|---|
| `GET /health` | plain GET |
| `POST /v1/payroll/calculate` | JSON body (`{ "batchName": "..." }`) |
| `GET /v1/payroll/output/:batchName` | plain GET |

## How to attach a file in Postman

Open the request -> **Body tab -> form-data** -> click the `file` row's value column -> a
**Select Files** button appears -> pick the file from the tables above -> Send. Postman
collections don't carry actual file bytes on export/import, only the field name, so this has
to be done once per request per Postman installation.
