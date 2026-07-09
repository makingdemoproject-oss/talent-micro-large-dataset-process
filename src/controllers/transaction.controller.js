const httpStatus = require('http-status');
const fs = require('fs/promises');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { successResponseGenerator } = require('../utils/ApiHelpers');
const transactionService = require('../services/transaction.service');

const importTransactions = catchAsync(async (req, res) => {
  if (!req.file) throw new ApiError(httpStatus.BAD_REQUEST, 'Excel file is required (field name: file)');
  if (!req.body.batchName) throw new ApiError(httpStatus.BAD_REQUEST, 'batchName is required');

  try {
    const result = await transactionService.bulkImportTransactions(req.file.path, req.body.batchName);
    const statusCode = result.success ? httpStatus.OK : httpStatus.UNPROCESSABLE_ENTITY;
    res.status(statusCode).send(successResponseGenerator(result));
  } finally {
    await fs.unlink(req.file.path).catch(() => {});
  }
});

module.exports = { importTransactions };
