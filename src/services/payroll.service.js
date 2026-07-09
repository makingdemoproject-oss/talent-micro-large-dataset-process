const httpStatus = require('http-status');
const { sequelize, PaymentOutput, ConsultantTransaction } = require('../db/models');
const ApiError = require('../utils/ApiError');
const importBatchService = require('./importBatch.service');

/**
 * Computes payout per consultant for a transaction batch and writes it into
 * payment_outputs. Deliberately a single set-based INSERT ... SELECT ... GROUP BY -
 * the aggregation (SUM of hours * rate * shift multiplier, TDS split) runs entirely
 * inside MySQL. Pulling millions of transaction rows into Node to sum them in JS
 * would be both slower and memory-hungry; the database engine is built for this.
 *
 * Re-running calculation for the same batchName is idempotent - the unique key on
 * (batch_name, consultant_id) turns the second run into an UPDATE via the row-alias
 * ON DUPLICATE KEY UPDATE form (MySQL 8.0.19+), so it's safe to call again after
 * correcting/re-importing transactions for the same batch.
 */
const CALCULATE_SQL = `
  INSERT INTO payment_outputs
    (batch_name, consultant_id, full_name, total_hours, gross_amount, tds_amount, net_payable_amount,
     bank_account_number, bank_name, pay_transfer_type, transfer_code, country, generated_at, created_at)
  SELECT
    ct.batch_name,
    ct.consultant_id,
    CONCAT(c.first_name, ' ', c.last_name)                                   AS full_name,
    SUM(ct.hours_worked)                                                     AS total_hours,
    SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier)          AS gross_amount,
    SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (tm.percentage / 100) AS tds_amount,
    SUM(ct.hours_worked * ct.pay_rate_per_hour * sm.pay_multiplier) * (1 - tm.percentage / 100) AS net_payable_amount,
    c.bank_account_number,
    c.bank_name,
    c.pay_transfer_type,
    c.transfer_code,
    c.country,
    NOW(),
    NOW()
  FROM consultant_transactions ct
  JOIN consultants c   ON c.consultant_id = ct.consultant_id
  JOIN shift_master sm ON sm.id = ct.shift_id
  JOIN tds_master tm   ON tm.id = c.tds_type_id
  WHERE ct.batch_name = :batchName
  GROUP BY ct.consultant_id, c.first_name, c.last_name, c.bank_account_number,
           c.bank_name, c.pay_transfer_type, c.transfer_code, c.country, tm.percentage
  ON DUPLICATE KEY UPDATE
    full_name           = VALUES(full_name),
    total_hours          = VALUES(total_hours),
    gross_amount         = VALUES(gross_amount),
    tds_amount           = VALUES(tds_amount),
    net_payable_amount   = VALUES(net_payable_amount),
    bank_account_number  = VALUES(bank_account_number),
    bank_name            = VALUES(bank_name),
    pay_transfer_type    = VALUES(pay_transfer_type),
    transfer_code        = VALUES(transfer_code),
    country              = VALUES(country),
    generated_at         = VALUES(generated_at);
`;

const calculatePayroll = async (batchName) => {
  const txnCount = await ConsultantTransaction.count({ where: { batchName } });
  if (txnCount === 0) {
    throw new ApiError(httpStatus.NOT_FOUND, `No transactions found for batchName '${batchName}'`);
  }

  const importBatch = await importBatchService.startBatch(batchName, 'PAYROLL_CALCULATION', txnCount);

  try {
    await sequelize.query(CALCULATE_SQL, { replacements: { batchName } });
  } catch (err) {
    await importBatchService.completeBatch(importBatch, {
      status: 'FAILED',
      errors: [{ row: 0, message: err.message }],
    });
    throw new ApiError(httpStatus.INTERNAL_SERVER_ERROR, `Payroll calculation failed: ${err.message}`);
  }

  const consultantsProcessed = await PaymentOutput.count({ where: { batchName } });
  await importBatchService.completeBatch(importBatch, { status: 'SUCCESS', successRows: consultantsProcessed });

  return { batchName, transactionsProcessed: txnCount, consultantsProcessed };
};

const getPayrollOutput = async (batchName, { page = 1, limit = 100 } = {}) => {
  const offset = (page - 1) * limit;
  const { rows, count } = await PaymentOutput.findAndCountAll({
    where: { batchName },
    order: [['consultantId', 'ASC']],
    limit,
    offset,
  });
  return { batchName, total: count, page, limit, rows };
};

module.exports = { calculatePayroll, getPayrollOutput };
