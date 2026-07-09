const express = require('express');
const upload = require('../middlewares/upload');
const transactionController = require('../controllers/transaction.controller');

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Transactions
 *   description: Bulk work-hour transaction import
 */

/**
 * @swagger
 * /transactions/import:
 *   post:
 *     summary: Bulk-import work-hour transactions into a named batch (all-or-nothing)
 *     tags: [Transactions]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [file, batchName]
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: .xlsx with columns consultantId, hoursWorked, payRatePerHour, shiftCode (SHIFT_1/2/3), startDate, endDate
 *               batchName:
 *                 type: string
 *                 description: Required - groups these rows for payroll calculation later
 *     responses:
 *       200:
 *         description: Import succeeded
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ImportResult' }
 *       422:
 *         description: One or more rows failed validation, referenced a missing consultant, or overlapped an existing/another row's date range - nothing was written
 */
router.post('/import', upload.single('file'), transactionController.importTransactions);

module.exports = router;
