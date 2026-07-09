const httpStatus = require('http-status');
const fs = require('fs/promises');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { successResponseGenerator } = require('../utils/ApiHelpers');
const consultantService = require('../services/consultant.service');

const importConsultants = catchAsync(async (req, res) => {
  if (!req.file) throw new ApiError(httpStatus.BAD_REQUEST, 'Excel file is required (field name: file)');
  const batchName = req.body.batchName || `CONSULTANT_IMPORT_${Date.now()}`;

  try {
    const result = await consultantService.bulkImportConsultants(req.file.path, batchName);
    const statusCode = result.success ? httpStatus.OK : httpStatus.UNPROCESSABLE_ENTITY;
    res.status(statusCode).send(successResponseGenerator(result));
  } finally {
    await fs.unlink(req.file.path).catch(() => {});
  }
});

const inactivateConsultants = catchAsync(async (req, res) => {
  if (!req.file) throw new ApiError(httpStatus.BAD_REQUEST, 'Excel file is required (field name: file)');
  const batchName = req.body.batchName || `CONSULTANT_INACTIVATE_${Date.now()}`;

  try {
    const result = await consultantService.bulkInactivateConsultants(req.file.path, batchName);
    const statusCode = result.success ? httpStatus.OK : httpStatus.UNPROCESSABLE_ENTITY;
    res.status(statusCode).send(successResponseGenerator(result));
  } finally {
    await fs.unlink(req.file.path).catch(() => {});
  }
});

module.exports = { importConsultants, inactivateConsultants };
