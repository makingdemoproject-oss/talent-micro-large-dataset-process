const express = require('express');
const consultantRoute = require('./consultant.route');
const transactionRoute = require('./transaction.route');
const payrollRoute = require('./payroll.route');
const docsRoute = require('./docs.route');

const router = express.Router();

router.use('/consultants', consultantRoute);
router.use('/transactions', transactionRoute);
router.use('/payroll', payrollRoute);
router.use('/docs', docsRoute);

module.exports = router;
