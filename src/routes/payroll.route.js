const express = require('express');
const payrollController = require('../controllers/payroll.controller');

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Payroll
 *   description: TDS-adjusted payout calculation and bank-transfer output
 */

/**
 * @swagger
 * /payroll/calculate:
 *   post:
 *     summary: Calculate payout per consultant for a transaction batch and write payment_outputs
 *     tags: [Payroll]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [batchName]
 *             properties:
 *               batchName: { type: string, description: A batchName previously used in /transactions/import }
 *     responses:
 *       200:
 *         description: Calculation complete (idempotent - safe to re-run after correcting transactions)
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiSuccess'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         batchName: { type: string }
 *                         transactionsProcessed: { type: integer }
 *                         consultantsProcessed: { type: integer }
 *       404:
 *         description: No transactions found for batchName
 */
router.post('/calculate', payrollController.calculate);

/**
 * @swagger
 * /payroll/output/{batchName}:
 *   get:
 *     summary: Get the paginated bank-transfer output rows for a calculated batch
 *     tags: [Payroll]
 *     parameters:
 *       - in: path
 *         name: batchName
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 100, maximum: 1000 }
 *     responses:
 *       200:
 *         description: Payout rows for this batch
 */
router.get('/output/:batchName', payrollController.getOutput);

module.exports = router;
