const ExcelJS = require('exceljs');
const fs = require('fs');

// Below this size, the plain in-memory Workbook API is used instead of the streaming
// reader (see STREAMING_READER_BUG_NOTE below) - for a file this small, memory is a
// non-issue and it's simply the more reliable code path.
const STREAMING_THRESHOLD_BYTES = 5 * 1024 * 1024; // 5MB

const buildRecordFromRow = (row, headers) => {
  const record = {};
  headers.forEach((header, idx) => {
    if (!header) return;
    const cellValue = row.values[idx];
    record[header] = cellValue && cellValue.result !== undefined ? cellValue.result : cellValue;
  });
  return record;
};

async function* readSmallFile(filePath) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);
  const worksheet = workbook.worksheets[0];
  let headers = null;
  for (let rowNumber = 1; rowNumber <= worksheet.rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    if (rowNumber === 1) {
      headers = row.values.map((v) => (v === undefined || v === null ? '' : String(v).trim()));
      continue;
    }
    yield { rowNumber, record: buildRecordFromRow(row, headers) };
  }
}

/**
 * STREAMING_READER_BUG_NOTE: ExcelJS's stream.xlsx.WorkbookReader intermittently throws
 * "Cannot read properties of undefined (reading 'sheets')" on very small files - observed
 * ~1 in 5 runs on a 2-data-row file, even without the (unused) `entries: 'emit'` option.
 * It never reproduced on the multi-hundred-thousand-row files used for the real perf
 * tests, so it's some internal race that only surfaces when the zip's parts resolve
 * unusually fast. Since streaming exists here purely to keep memory flat for huge files,
 * the fix is simply not to use it below STREAMING_THRESHOLD_BYTES (see readSmallFile).
 */
async function* readLargeFileStreaming(filePath) {
  const workbookReader = new ExcelJS.stream.xlsx.WorkbookReader(filePath, {
    sharedStrings: 'cache',
    worksheets: 'emit',
  });

  let headers = null;

  for await (const worksheetReader of workbookReader) {
    for await (const row of worksheetReader) {
      if (row.number === 1) {
        headers = row.values.map((v) => (v === undefined || v === null ? '' : String(v).trim()));
        continue;
      }
      yield { rowNumber: row.number, record: buildRecordFromRow(row, headers) };
    }
    break; // import templates are single-sheet by contract
  }
}

/**
 * Streams rows out of a .xlsx file, keyed by the header row's column names (row 1 is
 * consumed as the header and never yielded). Memory stays flat for large files via
 * ExcelJS's streaming reader; small files use the plain reader for reliability (see
 * STREAMING_READER_BUG_NOTE above).
 */
function streamExcelRecords(filePath) {
  const { size } = fs.statSync(filePath);
  return size <= STREAMING_THRESHOLD_BYTES ? readSmallFile(filePath) : readLargeFileStreaming(filePath);
}

module.exports = { streamExcelRecords };
