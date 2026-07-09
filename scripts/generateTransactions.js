// Generates a sample transactions .xlsx file for every consultant currently in the DB,
// with MIN_TXN-MAX_TXN transactions each (default 2-3, which yields ~30-45 lakh rows for
// 15 lakh consultants - matching the assignment's target volume). Date ranges per consultant
// are built as non-overlapping contiguous blocks across the target month BY CONSTRUCTION,
// so this generator can never itself produce a file that fails the overlap-validation rule.
//
// Usage: MIN_TXN=2 MAX_TXN=3 MONTH=2026-06 CONSULTANT_LIMIT=1500000 node scripts/generateTransactions.js
const ExcelJS = require('exceljs');
const path = require('path');
const fs = require('fs');
const { Consultant, sequelize } = require('../src/db/models');

const MIN_TXN = parseInt(process.env.MIN_TXN || '2', 10);
const MAX_TXN = parseInt(process.env.MAX_TXN || '3', 10);
const MONTH = process.env.MONTH || '2026-06';
const LIMIT = process.env.CONSULTANT_LIMIT ? parseInt(process.env.CONSULTANT_LIMIT, 10) : null;

const SHIFT_CODES = ['SHIFT_1', 'SHIFT_2', 'SHIFT_3'];
const randomOf = (arr) => arr[Math.floor(Math.random() * arr.length)];
const daysInMonth = (year, month) => new Date(year, month, 0).getDate();
const pad2 = (n) => String(n).padStart(2, '0');

// Splits the month into `count` contiguous, non-overlapping blocks and picks a 1-3 day
// span inside each - guarantees zero overlap without needing to check pairs afterwards.
const generateNonOverlappingRanges = (count, year, month) => {
  const totalDays = daysInMonth(year, month);
  const blockSize = Math.max(1, Math.floor(totalDays / count));
  const ranges = [];
  let cursor = 1;
  for (let i = 0; i < count; i += 1) {
    const blockEnd = i === count - 1 ? totalDays : Math.min(totalDays, cursor + blockSize - 1);
    const spanMax = Math.max(1, Math.min(3, blockEnd - cursor + 1));
    const span = 1 + Math.floor(Math.random() * spanMax);
    const start = cursor;
    const end = Math.min(start + span - 1, blockEnd);
    ranges.push([start, end]);
    cursor = blockEnd + 1;
    if (cursor > totalDays) break;
  }
  return ranges.map(([s, e]) => [`${year}-${pad2(month)}-${pad2(s)}`, `${year}-${pad2(month)}-${pad2(e)}`]);
};

async function main() {
  const [year, month] = MONTH.split('-').map(Number);
  const outDir = path.join(__dirname, '../sample-data');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `transactions-${MONTH}.xlsx`);

  console.log('Fetching consultant IDs from DB...');
  const findOptions = { attributes: ['consultantId'], raw: true, order: [['consultantId', 'ASC']] };
  if (LIMIT) findOptions.limit = LIMIT;
  const consultants = await Consultant.findAll(findOptions);
  console.log(`${consultants.length} consultants loaded`);

  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: outFile, useStyles: false, useSharedStrings: false });
  const sheet = workbook.addWorksheet('Transactions');
  sheet.addRow(['consultantId', 'hoursWorked', 'payRatePerHour', 'shiftCode', 'startDate', 'endDate']).commit();

  const start = Date.now();
  let totalRows = 0;
  for (let i = 0; i < consultants.length; i += 1) {
    const id = consultants[i].consultantId;
    const txnCount = MIN_TXN + Math.floor(Math.random() * (MAX_TXN - MIN_TXN + 1));
    const ranges = generateNonOverlappingRanges(txnCount, year, month);
    const payRate = 300 + Math.floor(Math.random() * 700);
    ranges.forEach(([s, e]) => {
      const days = (new Date(e) - new Date(s)) / 86400000 + 1;
      const row = sheet.addRow([id, (days * 8).toFixed(2), payRate, randomOf(SHIFT_CODES), s, e]);
      row.commit();
      totalRows += 1;
    });
    if ((i + 1) % 200000 === 0) {
      console.log(`${i + 1}/${consultants.length} consultants processed, ${totalRows} txn rows so far (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    }
  }
  sheet.commit();
  await workbook.commit();
  await sequelize.close();
  console.log(`Done: ${totalRows} transaction rows -> ${outFile} in ${((Date.now() - start) / 1000).toFixed(1)}s`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
