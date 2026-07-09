const Joi = require('joi');

// One row of the consultant bulk-import excel sheet.
// Column headers in the sheet must match these keys exactly (case-sensitive).
const consultantRowSchema = Joi.object({
  consultantId: Joi.string()
    .trim()
    .pattern(/^[A-Za-z0-9_-]{3,20}$/)
    .required()
    .messages({ 'string.pattern.base': 'consultantId must be 3-20 chars, letters/digits/-/_ only' }),
  firstName: Joi.string().trim().min(1).max(100).required(),
  lastName: Joi.string().trim().min(1).max(100).required(),
  email: Joi.string().trim().email().max(150).required(),
  countryCode: Joi.string()
    .trim()
    .pattern(/^\+\d{1,4}$/)
    .required()
    .messages({ 'string.pattern.base': 'countryCode must look like +91, +1, +44 etc.' }),
  mobileNumber: Joi.string()
    .trim()
    .pattern(/^\d{6,15}$/)
    .required()
    .messages({ 'string.pattern.base': 'mobileNumber must be 6-15 digits, no symbols' }),
  bankAccountNumber: Joi.string().trim().min(4).max(34).required(),
  bankName: Joi.string().trim().min(1).max(150).required(),
  country: Joi.string().trim().min(1).max(100).required(),
  payTransferType: Joi.string().trim().uppercase().valid('IBAN', 'SWIFT', 'IFSC', 'CHEQUE').required(),
  transferCode: Joi.string().trim().max(34).allow('', null),
  bankTypeCode: Joi.string().trim().max(20).allow('', null),
  // resolved against tds_master.code by the service layer (unknown codes are reported as row errors)
  tdsTypeCode: Joi.string().trim().uppercase().required(),
  // resolved against status_master.code; defaults to ACTIVE when the column is blank
  statusCode: Joi.string().trim().uppercase().valid('ACTIVE', 'INACTIVE', 'SUSPENDED', 'TERMINATED').default('ACTIVE'),
});

const inactivateRowSchema = Joi.object({
  consultantId: Joi.string().trim().required(),
});

module.exports = { consultantRowSchema, inactivateRowSchema };
