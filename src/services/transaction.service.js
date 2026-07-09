const httpStatus = require('http-status');
const { ConsultantTransaction, TransactionImportStaging, sequelize } = require('../db/models');
const { transactionRowSchema } = require('../validations/transaction.validation');
const { streamExcelRecords } = require('../utils/excelStream');
const { loadShiftMap } = require('../utils/masters');
const config = require('../config/config');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const importBatchService = require('./importBatch.service');

/**
 * Bulk-imports work-hour transactions from an excel file into one named batch.
 *
 * Staging-table design (see consultant.service.js and README for the full story of why -
 * short version: reading the file once and holding validated rows in Node memory OOM-
 * crashed at real scale on this machine, so validated rows are streamed into a
 * `transaction_import_staging` table in small chunks instead, keeping Node memory flat).
 *
 * The overlap rule ("no two of a consultant's date ranges may overlap") is inherently a
 * cross-row comparison. Rather than loading ranges into a JS Map and comparing them there,
 * it's expressed as two SQL self-joins against the staging table - one against itself
 * (intra-batch overlaps) and one against the already-committed `consultant_transactions`
 * table (cross-batch overlaps) - so the comparison work happens in the database, using the
 * (batch_name, consultant_id, start_date, end_date) index, instead of in application memory.
 */
const bulkImportTransactions = async (filePath, batchName) => {
  const shiftMap = await loadShiftMap();
  const errors = [];
  let totalRows = 0;

  const importBatch = await importBatchService.startBatch(batchName, 'TRANSACTION_IMPORT');

  const t = await sequelize.transaction();
  const readStart = Date.now();
  try {
    let buffer = [];
    const flush = async () => {
      if (!buffer.length) return;
      await TransactionImportStaging.bulkCreate(buffer, { transaction: t, validate: false });
      buffer = [];
    };

    for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
      totalRows += 1;
      const { error, value } = transactionRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
      if (error) {
        errors.push({ row: rowNumber, message: error.details.map((d) => d.message).join('; ') });
        continue;
      }
      if (!shiftMap.has(value.shiftCode)) {
        errors.push({ row: rowNumber, message: `Unknown shiftCode '${value.shiftCode}'` });
        continue;
      }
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
    await flush();
    const readMs = Date.now() - readStart;

    const dedupeStart = Date.now();

    const [missingConsultants] = await sequelize.query(
      `SELECT s.row_number AS row_num, s.consultant_id AS id
       FROM transaction_import_staging s
       LEFT JOIN consultants c ON c.consultant_id = s.consultant_id
       WHERE s.batch_name = :batchName AND c.consultant_id IS NULL`,
      { replacements: { batchName }, transaction: t },
    );
    missingConsultants.forEach((r) => errors.push({ row: r.row_num, message: `consultantId '${r.id}' not found` }));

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
    intraBatchOverlaps.forEach((r) =>
      errors.push({ row: r.other_row, message: `Overlapping date range with row ${r.row_num} for consultant '${r.id}'` }),
    );

    const [existingOverlaps] = await sequelize.query(
      `SELECT s.row_number AS row_num, s.consultant_id AS id, t.start_date AS existing_start, t.end_date AS existing_end
       FROM transaction_import_staging s
       JOIN consultant_transactions t ON t.consultant_id = s.consultant_id
        AND s.start_date <= t.end_date AND s.end_date >= t.start_date
       WHERE s.batch_name = :batchName`,
      { replacements: { batchName }, transaction: t },
    );
    existingOverlaps.forEach((r) =>
      errors.push({
        row: r.row_num,
        message: `Overlaps an existing transaction (${r.existing_start} to ${r.existing_end}) for consultant '${r.id}'`,
      }),
    );

    const dedupeMs = Date.now() - dedupeStart;

    if (errors.length > 0) {
      await t.rollback();
      await importBatchService.completeBatch(importBatch, { status: 'FAILED', errorRows: errors.length, errors });
      return { success: false, batchName, totalRows, successRows: 0, errorRows: errors.length, errors };
    }

    const insertStart = Date.now();
    await sequelize.query(
      `INSERT INTO consultant_transactions
         (consultant_id, batch_name, hours_worked, pay_rate_per_hour, shift_id, start_date, end_date, created_at)
       SELECT s.consultant_id, s.batch_name, s.hours_worked, s.pay_rate_per_hour, sm.id, s.start_date, s.end_date, NOW()
       FROM transaction_import_staging s
       JOIN shift_master sm ON sm.code = s.shift_code
       WHERE s.batch_name = :batchName`,
      { replacements: { batchName }, transaction: t },
    );
    await TransactionImportStaging.destroy({ where: { batchName }, transaction: t });
    await t.commit();

    logger.info({ batchName, totalRows, readMs, dedupeMs, insertMs: Date.now() - insertStart }, 'transaction import timing');
    await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows: totalRows, errorRows: 0 });
    return { success: true, batchName, totalRows, successRows: totalRows, errorRows: 0, errors: [] };
  } catch (err) {
    await t.rollback();
    logger.error(err, 'transaction bulk import failed');
    await importBatchService.completeBatch(importBatch, {
      status: 'FAILED',
      errorRows: totalRows,
      errors: [{ row: 0, message: `Import aborted: ${err.message}` }],
    });
    throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Import failed while writing to the database. No rows were committed.');
  }
};

module.exports = { bulkImportTransactions };
