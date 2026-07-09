const httpStatus = require('http-status');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { successResponseGenerator } = require('../utils/ApiHelpers');
const payrollService = require('../services/payroll.service');

const calculate = catchAsync(async (req, res) => {
  if (!req.body.batchName) throw new ApiError(httpStatus.BAD_REQUEST, 'batchName is required');
  const result = await payrollService.calculatePayroll(req.body.batchName);
  res.status(httpStatus.OK).send(successResponseGenerator(result));
});

const getOutput = catchAsync(async (req, res) => {
  const page = parseInt(req.query.page, 10) || 1;
  const limit = Math.min(parseInt(req.query.limit, 10) || 100, 1000);
  const result = await payrollService.getPayrollOutput(req.params.batchName, { page, limit });
  res.status(httpStatus.OK).send(successResponseGenerator(result));
});

module.exports = { calculate, getOutput };
