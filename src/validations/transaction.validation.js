const Joi = require('joi');

// One row of the transaction bulk-import excel sheet. batchName is NOT a column - it is
// supplied once per upload (form field) and stamped onto every row of that file.
const transactionRowSchema = Joi.object({
  consultantId: Joi.string().trim().required(),
  hoursWorked: Joi.number().positive().max(744).required(), // 744 = max hours in a 31-day month
  payRatePerHour: Joi.number().positive().required(),
  shiftCode: Joi.string().trim().uppercase().valid('SHIFT_1', 'SHIFT_2', 'SHIFT_3').required(),
  startDate: Joi.date().iso().required(),
  endDate: Joi.date().iso().min(Joi.ref('startDate')).required(),
});

module.exports = { transactionRowSchema };
