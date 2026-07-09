// Generates a sample consultants .xlsx file at any scale (default 15 lakh) using ExcelJS's
// streaming writer, so memory stays flat regardless of row count - the same concern that
// drives the streaming *reader* used by the import APIs.
//
// Usage: node scripts/generateConsultants.js [totalCount]
const ExcelJS = require('exceljs');
const path = require('path');
const fs = require('fs');

const TOTAL = parseInt(process.argv[2] || '1500000', 10);
const outDir = path.join(__dirname, '../sample-data');
if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, `consultants-${TOTAL}.xlsx`);

const COUNTRIES = [
  { country: 'India', code: '+91', bank: 'HDFC Bank', transferType: 'IFSC', bankTypeCode: 'PVT' },
  { country: 'USA', code: '+1', bank: 'Bank of America', transferType: 'SWIFT', bankTypeCode: 'COMM' },
  { country: 'UK', code: '+44', bank: 'Barclays', transferType: 'IBAN', bankTypeCode: 'COMM' },
  { country: 'Germany', code: '+49', bank: 'Deutsche Bank', transferType: 'IBAN', bankTypeCode: 'COMM' },
  { country: 'UAE', code: '+971', bank: 'Emirates NBD', transferType: 'SWIFT', bankTypeCode: 'COMM' },
];
const TDS_TYPES = ['STANDARD', 'SENIOR_CITIZEN', 'NRI', 'NIL'];
const STATUSES = ['ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE', 'INACTIVE'];

const randomOf = (arr) => arr[Math.floor(Math.random() * arr.length)];
const randDigits = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 10)).join('');

async function main() {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: outFile, useStyles: false, useSharedStrings: false });
  const sheet = workbook.addWorksheet('Consultants');
  sheet
    .addRow([
      'consultantId', 'firstName', 'lastName', 'email', 'countryCode', 'mobileNumber',
      'bankAccountNumber', 'bankName', 'country', 'payTransferType', 'transferCode',
      'bankTypeCode', 'tdsTypeCode', 'statusCode',
    ])
    .commit();

  const start = Date.now();
  for (let i = 1; i <= TOTAL; i += 1) {
    const c = randomOf(COUNTRIES);
    const id = `CONS${String(i).padStart(7, '0')}`;
    const row = sheet.addRow([
      id,
      `First${i}`,
      `Last${i}`,
      `consultant${i}@example.com`,
      c.code,
      randDigits(10),
      `AC${randDigits(12)}`,
      c.bank,
      c.country,
      c.transferType,
      c.transferType === 'CHEQUE' ? '' : `${c.bankTypeCode}${randDigits(8)}`,
      c.bankTypeCode,
      randomOf(TDS_TYPES),
      randomOf(STATUSES),
    ]);
    row.commit();
    if (i % 200000 === 0) {
      console.log(`${i}/${TOTAL} rows written (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    }
  }
  sheet.commit();
  await workbook.commit();
  console.log(`Done: ${TOTAL} consultants -> ${outFile} in ${((Date.now() - start) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
