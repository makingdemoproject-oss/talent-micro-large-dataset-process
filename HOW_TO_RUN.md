# How to Run This Project

## 1. Prerequisites

- Node.js 18+ installed
- MySQL 8.x installed (see below if not already set up on this machine)

## 2. Start MySQL (this machine only)

MySQL here runs as a background process, not a Windows service (no admin rights were available
during setup). Every time you restart your laptop, run this once:

```powershell
powershell -File D:\mysql-config\start-mysql.ps1
```

To make MySQL start automatically on every boot instead (one-time, needs admin):
```powershell
# Right-click PowerShell -> "Run as Administrator", then:
powershell -File D:\mysql-config\install-service-as-admin.ps1
```

Check it's up:
```bash
"C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -u root -pRoot@12345 -e "SELECT 1"
```

## 3. Install dependencies

```bash
cd D:\talent-micro-project
npm install
```

## 4. Configure environment

`.env` already exists with working defaults for this machine (DB user `talent_app` /
`talent_micro_project` database, already created). If setting up fresh elsewhere:

```bash
cp .env.example .env
# edit DB_HOST / DB_USERNAME / DB_PASSWORD / DB_NAME to match your MySQL
```

## 5. Create the database schema

```bash
npm run db:migrate     # creates all tables
npm run db:seed        # loads status/TDS/shift master data (required - APIs depend on it)
```

## 6. Start the server

```bash
npm run dev             # auto-restart on file changes (nodemon)
# or
npm start                # plain node
```

Server runs at **http://localhost:4000**. Confirm it's up:
```bash
curl http://localhost:4000/health
# {"success":true,"data":{"status":"ok","db":"connected"}}
```

## 7. Explore / call the APIs

- **Swagger UI**: http://localhost:4000/v1/docs
- **Postman**: import `postman_collection.json` from the project root
- **Sample test files**: already in `sample-data/` (`smoke-consultants-clean.xlsx`,
  `smoke-transactions-clean.xlsx`, etc.) - upload these via Postman/Swagger/curl to try the
  APIs immediately without generating your own data.

Quick curl smoke test of all 4 APIs in order:
```bash
cd D:\talent-micro-project

curl -X POST http://localhost:4000/v1/consultants/import \
  -F "file=@sample-data/smoke-consultants-clean.xlsx" -F "batchName=DEMO_CONSULTANTS"

curl -X POST http://localhost:4000/v1/transactions/import \
  -F "file=@sample-data/smoke-transactions-clean.xlsx" -F "batchName=DEMO_TXN"

curl -X POST http://localhost:4000/v1/payroll/calculate \
  -H "Content-Type: application/json" -d "{\"batchName\":\"DEMO_TXN\"}"

curl http://localhost:4000/v1/payroll/output/DEMO_TXN
```

## 8. Generate larger sample data (optional)

```bash
node scripts/generateConsultants.js 100000
MIN_TXN=1 MAX_TXN=2 MONTH=2026-06 CONSULTANT_LIMIT=100000 node scripts/generateTransactions.js
```
Produces `.xlsx` files in `sample-data/`. Any row count works - see `PERFORMANCE.md` for why
this repo's own measurements use 1 lakh/1.5 lakh instead of the assignment's full 15L/45L
(this machine's ~3.9GB RAM), and what changes at the larger scale.

## 9. Resetting the database (start over with empty tables)

```bash
npm run db:migrate:undo:all
npm run db:migrate
npm run db:seed
```

## Where to read more

| File | What's in it |
|---|---|
| `README.md` | Schema, API list, design decisions and why each was made |
| `FLOW.md` | Step-by-step code walkthrough of each API's request flow, with code snippets |
| `PERFORMANCE.md` | Measured timings, the 3 designs tried before landing on the current one, and known bugs found/fixed during testing |
