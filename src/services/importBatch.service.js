const { ImportBatch } = require('../db/models');

const MAX_ERRORS_STORED = 1000;

const startBatch = async (batchName, type, totalRows = 0) =>
  ImportBatch.create({ batchName, type, status: 'PROCESSING', totalRows, startedAt: new Date() });

const completeBatch = async (batch, { status, successRows = 0, errorRows = 0, errors = [] }) =>
  batch.update({
    status,
    successRows,
    errorRows,
    errors: errors.length ? errors.slice(0, MAX_ERRORS_STORED) : null,
    completedAt: new Date(),
  });

module.exports = { startBatch, completeBatch, MAX_ERRORS_STORED };
