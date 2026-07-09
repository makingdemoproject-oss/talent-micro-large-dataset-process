const express = require('express');
const upload = require('../middlewares/upload');
const consultantController = require('../controllers/consultant.controller');

const router = express.Router();

/**
 * @swagger
 * tags:
 *   name: Consultants
 *   description: Bulk consultant management
 */

/**
 * @swagger
 * /consultants/import:
 *   post:
 *     summary: Bulk-import consultants from an excel sheet (all-or-nothing)
 *     tags: [Consultants]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *                 description: .xlsx with columns consultantId, firstName, lastName, email, countryCode, mobileNumber, bankAccountNumber, bankName, country, payTransferType, transferCode, bankTypeCode, tdsTypeCode, statusCode
 *               batchName:
 *                 type: string
 *                 description: Optional; auto-generated if omitted
 *     responses:
 *       200:
 *         description: Import succeeded (all rows written)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ImportResult' }
 *       422:
 *         description: Import rejected - one or more rows failed validation/duplicate checks, nothing was written
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ImportResult' }
 */
router.post('/import', upload.single('file'), consultantController.importConsultants);

/**
 * @swagger
 * /consultants/inactivate:
 *   post:
 *     summary: Bulk-inactivate consultants from an excel sheet (single consultantId column)
 *     tags: [Consultants]
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file: { type: string, format: binary, description: .xlsx with a single consultantId column }
 *               batchName: { type: string }
 *     responses:
 *       200:
 *         description: All listed consultants marked INACTIVE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/ImportResult' }
 *       422:
 *         description: One or more consultantIds not found - nothing was updated
 */
router.post('/inactivate', upload.single('file'), consultantController.inactivateConsultants);

module.exports = router;
