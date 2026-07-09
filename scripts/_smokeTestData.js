// Throwaway helper: generates tiny sample .xlsx files to functionally smoke-test the APIs
// before running the full 15L/45L scale generators. Not part of the product surface.
const ExcelJS = require('exceljs');
const path = require('path');

const outDir = path.join(__dirname, '../sample-data');

const CONSULTANT_HEADERS = [
  'consultantId', 'firstName', 'lastName', 'email', 'countryCode', 'mobileNumber',
  'bankAccountNumber', 'bankName', 'country', 'payTransferType', 'transferCode',
  'bankTypeCode', 'tdsTypeCode', 'statusCode',
];

const buildConsultants = async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Consultants');
  ws.addRow(CONSULTANT_HEADERS);
  for (let i = 1; i <= 5; i += 1) {
    ws.addRow([
      `CONS000${i}`, `First${i}`, `Last${i}`, `consultant${i}@example.com`, '+91', `900000000${i}`,
      `IN00000000000${i}`, 'HDFC Bank', 'India', 'IFSC', `HDFC000123${i}`, 'PVT', 'STANDARD', 'ACTIVE',
    ]);
  }
  // row 7 -> duplicate consultantId (CONS0001) to prove the dedupe-within-file check works
  ws.addRow(['CONS0001', 'Dup', 'Licate', 'dup@example.com', '+91', '9000000099', 'IN000000009', 'HDFC Bank', 'India', 'IFSC', 'HDFC0001239', 'PVT', 'STANDARD', 'ACTIVE']);
  await wb.xlsx.writeFile(path.join(outDir, 'smoke-consultants-with-error.xlsx'));

  const wb2 = new ExcelJS.Workbook();
  const ws2 = wb2.addWorksheet('Consultants');
  ws2.addRow(CONSULTANT_HEADERS);
  for (let i = 1; i <= 5; i += 1) {
    ws2.addRow([
      `CONS000${i}`, `First${i}`, `Last${i}`, `consultant${i}@example.com`, '+91', `900000000${i}`,
      `IN00000000000${i}`, 'HDFC Bank', 'India', 'IFSC', `HDFC000123${i}`, 'PVT', 'STANDARD', 'ACTIVE',
    ]);
  }
  await wb2.xlsx.writeFile(path.join(outDir, 'smoke-consultants-clean.xlsx'));
};

const buildInactivate = async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inactivate');
  ws.addRow(['consultantId']);
  ws.addRow(['CONS0001']);
  ws.addRow(['CONS0002']);
  await wb.xlsx.writeFile(path.join(outDir, 'smoke-inactivate.xlsx'));
};

const buildTransactions = async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Transactions');
  ws.addRow(['consultantId', 'hoursWorked', 'payRatePerHour', 'shiftCode', 'startDate', 'endDate']);
  ws.addRow(['CONS0001', 8, 500, 'SHIFT_1', '2026-06-01', '2026-06-01']);
  ws.addRow(['CONS0001', 8, 500, 'SHIFT_2', '2026-06-02', '2026-06-02']);
  ws.addRow(['CONS0003', 10, 450, 'SHIFT_3', '2026-06-01', '2026-06-03']);
  await wb.xlsx.writeFile(path.join(outDir, 'smoke-transactions-clean.xlsx'));

  const wbOverlap = new ExcelJS.Workbook();
  const wsO = wbOverlap.addWorksheet('Transactions');
  wsO.addRow(['consultantId', 'hoursWorked', 'payRatePerHour', 'shiftCode', 'startDate', 'endDate']);
  wsO.addRow(['CONS0001', 8, 500, 'SHIFT_1', '2026-06-01', '2026-06-01']);
  await wbOverlap.xlsx.writeFile(path.join(outDir, 'smoke-transactions-overlap.xlsx'));
};

(async () => {
  await buildConsultants();
  await buildInactivate();
  await buildTransactions();
  console.log('Smoke test excel files written to', outDir);
})();
