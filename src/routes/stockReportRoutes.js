const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { submitStockReport } = require('../controllers/stockReportController');

router.post('/', authenticate, submitStockReport);

module.exports = router;