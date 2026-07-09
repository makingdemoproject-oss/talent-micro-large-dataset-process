const httpStatus = require('http-status');
const { Consultant, ConsultantImportStaging, sequelize } = require('../db/models');
const { consultantRowSchema, inactivateRowSchema } = require('../validations/consultant.validation');
const { streamExcelRecords } = require('../utils/excelStream');
const { loadTdsMap, loadStatusMap } = require('../utils/masters');
const chunk = require('../utils/chunk');
const asyncPool = require('../utils/asyncPool');
const ApiError = require('../utils/ApiError');
const config = require('../config/config');
const logger = require('../utils/logger');
const importBatchService = require('./importBatch.service');

const DEDUPE_CONCURRENCY = 8;

/**
 * Chunked "IN (...)" existence check, run with limited concurrency across the pool.
 * Returns the subset of `ids` that already exist in the consultants table.
 */
const findExistingConsultantIds = async (ids) => {
  const chunks = chunk(ids, config.import.dedupeChunkSize);
  const results = await asyncPool(DEDUPE_CONCURRENCY, chunks, (idsChunk) =>
    Consultant.findAll({ where: { consultantId: idsChunk }, attributes: ['consultantId'], raw: true }),
  );
  return results.flat().map((r) => r.consultantId);
};

/**
 * Bulk-imports consultants from an excel file.
 *
 * STAGING-TABLE DESIGN (see README "Design Decisions - performance rewrite" for the full
 * story of how this was arrived at). Two earlier designs were tried and measured on real
 * hardware before this one:
 *   1. Two-pass streaming (read file twice: once to validate, once to insert) - memory-flat
 *      but slow, because profiling showed ExcelJS's XLSX parse - not Joi, not MySQL - is the
 *      dominant cost (~130us/row), so reading twice paid that cost twice (~939s @ 1.5M rows).
 *   2. Single-pass with the full validated row set buffered in Node memory - much faster
 *      (fewer parses) but it OOM-crashed the process at 1.5M rows on this machine's ~3.9GB
 *      of RAM ("JavaScript heap out of memory").
 * This version keeps single-pass's one-read speed while keeping memory flat: the file is
 * read once, and each validated row is written into a small, fixed-size chunk buffer that
 * flushes into a `consultant_import_staging` table (same connection/transaction) as soon as
 * it fills - Node never holds more than one chunk of rows at a time. Only a Set of ID
 * strings (for in-file duplicate detection) lives for the whole import, which is cheap even
 * at 1.5M rows (~20-30MB). Duplicate-vs-database detection and the actual insert into
 * `consultants` both become single set-based SQL statements (`JOIN`/`INSERT...SELECT`)
 * against the staging table - which is also the standard textbook ETL pattern for loading
 * more data than comfortably fits in application memory.
 */
const bulkImportConsultants = async (filePath, batchName) => {
  const [tdsMap, statusMap] = await Promise.all([loadTdsMap(), loadStatusMap()]);
  const errors = [];
  const seenIds = new Set();
  const seenEmails = new Set();
  let totalRows = 0;

  const importBatch = await importBatchService.startBatch(batchName, 'CONSULTANT_IMPORT');

  const t = await sequelize.transaction();
  const readStart = Date.now();
  try {
    let buffer = [];
    const flush = async () => {
      if (!buffer.length) return;
      await ConsultantImportStaging.bulkCreate(buffer, { transaction: t, validate: false });
      buffer = [];
    };

    for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
      totalRows += 1;
      const { error, value } = consultantRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
      if (error) {
        errors.push({ row: rowNumber, message: error.details.map((d) => d.message).join('; ') });
        continue;
      }
      if (!tdsMap.has(value.tdsTypeCode)) {
        errors.push({ row: rowNumber, message: `Unknown tdsTypeCode '${value.tdsTypeCode}'` });
        continue;
      }
      if (seenIds.has(value.consultantId)) {
        errors.push({ row: rowNumber, message: `Duplicate consultantId '${value.consultantId}' in this file` });
        continue;
      }
      if (seenEmails.has(value.email)) {
        errors.push({ row: rowNumber, message: `Duplicate email '${value.email}' in this file` });
        continue;
      }
      seenIds.add(value.consultantId);
      seenEmails.add(value.email);
      buffer.push({
        batchName,
        rowNumber,
        consultantId: value.consultantId,
        firstName: value.firstName,
        lastName: value.lastName,
        email: value.email,
        countryCode: value.countryCode,
        mobileNumber: value.mobileNumber,
        bankAccountNumber: value.bankAccountNumber,
        bankName: value.bankName,
        country: value.country,
        payTransferType: value.payTransferType,
        transferCode: value.transferCode || null,
        bankTypeCode: value.bankTypeCode || null,
        tdsTypeCode: value.tdsTypeCode,
        statusCode: value.statusCode,
      });
      if (buffer.length >= config.import.chunkSize) await flush();
    }
    await flush();
    const readMs = Date.now() - readStart;

    const dedupeStart = Date.now();
    const [dupIdRows] = await sequelize.query(
      `SELECT s.row_number AS row_num, s.consultant_id AS id
       FROM consultant_import_staging s
       JOIN consultants c ON c.consultant_id = s.consultant_id
       WHERE s.batch_name = :batchName`,
      { replacements: { batchName }, transaction: t },
    );
    dupIdRows.forEach((r) => errors.push({ row: r.row_num, message: `consultantId '${r.id}' already exists in database` }));

    const [dupEmailRows] = await sequelize.query(
      `SELECT s.row_number AS row_num, s.email AS email
       FROM consultant_import_staging s
       JOIN consultants c ON c.email = s.email
       WHERE s.batch_name = :batchName`,
      { replacements: { batchName }, transaction: t },
    );
    dupEmailRows.forEach((r) => errors.push({ row: r.row_num, message: `email '${r.email}' already exists in database` }));
    const dedupeMs = Date.now() - dedupeStart;

    if (errors.length > 0) {
      await t.rollback(); // discards the staged rows for this batch too - nothing persists
      await importBatchService.completeBatch(importBatch, { status: 'FAILED', errorRows: errors.length, errors });
      return { success: false, batchName, totalRows, successRows: 0, errorRows: errors.length, errors };
    }

    const insertStart = Date.now();
    await sequelize.query(
      `INSERT INTO consultants
         (consultant_id, first_name, last_name, email, country_code, mobile_number,
          bank_account_number, bank_name, country, pay_transfer_type, transfer_code,
          bank_type_code, tds_type_id, status_id, created_at, updated_at)
       SELECT
         s.consultant_id, s.first_name, s.last_name, s.email, s.country_code, s.mobile_number,
         s.bank_account_number, s.bank_name, s.country, s.pay_transfer_type, s.transfer_code,
         s.bank_type_code, tm.id, sm.id, NOW(), NOW()
       FROM consultant_import_staging s
       JOIN tds_master tm ON tm.code = s.tds_type_code
       JOIN status_master sm ON sm.code = s.status_code
       WHERE s.batch_name = :batchName`,
      { replacements: { batchName }, transaction: t },
    );
    await ConsultantImportStaging.destroy({ where: { batchName }, transaction: t });
    await t.commit();

    logger.info({ batchName, totalRows, readMs, dedupeMs, insertMs: Date.now() - insertStart }, 'consultant import timing');
    await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows: totalRows, errorRows: 0 });
    return { success: true, batchName, totalRows, successRows: totalRows, errorRows: 0, errors: [] };
  } catch (err) {
    await t.rollback();
    logger.error(err, 'consultant bulk import failed');
    await importBatchService.completeBatch(importBatch, {
      status: 'FAILED',
      errorRows: totalRows,
      errors: [{ row: 0, message: `Import aborted: ${err.message}` }],
    });
    throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Import failed while writing to the database. No rows were committed.');
  }
};

/**
 * Bulk-inactivates consultants from an excel file containing a single `consultantId` column.
 * Same all-or-nothing contract as import: if any ID doesn't exist, nothing is updated.
 * A single-column ID list is tiny even at large row counts, so no staging table is needed
 * here - the Set-of-IDs approach is already flat enough in memory.
 */
const bulkInactivateConsultants = async (filePath, batchName) => {
  const statusMap = await loadStatusMap();
  const errors = [];
  const seenIds = new Map();
  let totalRows = 0;

  const importBatch = await importBatchService.startBatch(batchName, 'CONSULTANT_INACTIVATE');

  for await (const { rowNumber, record } of streamExcelRecords(filePath)) {
    totalRows += 1;
    const { error, value } = inactivateRowSchema.validate(record, { abortEarly: false, stripUnknown: true });
    if (error) {
      errors.push({ row: rowNumber, message: error.details.map((d) => d.message).join('; ') });
      continue;
    }
    if (!seenIds.has(value.consultantId)) {
      seenIds.set(value.consultantId, rowNumber);
    }
  }

  if (seenIds.size > 0) {
    const existingIds = new Set(await findExistingConsultantIds([...seenIds.keys()]));
    seenIds.forEach((rowNumber, id) => {
      if (!existingIds.has(id)) {
        errors.push({ row: rowNumber, message: `consultantId '${id}' not found` });
      }
    });
  }

  if (errors.length > 0) {
    await importBatchService.completeBatch(importBatch, { status: 'FAILED', errorRows: errors.length, errors });
    return { success: false, batchName, totalRows, successRows: 0, errorRows: errors.length, errors };
  }

  const inactiveStatusId = statusMap.get('INACTIVE').id;
  const ids = [...seenIds.keys()];
  const idChunks = chunk(ids, config.import.chunkSize);
  const t = await sequelize.transaction();
  try {
    for (const idsChunk of idChunks) {
      await Consultant.update({ statusId: inactiveStatusId }, { where: { consultantId: idsChunk }, transaction: t });
    }
    await t.commit();
  } catch (err) {
    await t.rollback();
    logger.error(err, 'consultant bulk inactivate failed mid-update');
    throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, 'Inactivation failed while writing to the database. No rows were changed.');
  }

  await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows: ids.length, errorRows: 0 });
  return { success: true, batchName, totalRows, successRows: ids.length, errorRows: 0, errors: [] };
};

module.exports = { bulkImportConsultants, bulkInactivateConsultants, findExistingConsultantIds };
