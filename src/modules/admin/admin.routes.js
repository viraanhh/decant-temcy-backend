const express = require('express');
const router = express.Router();
const {
  getDashboardStats,
  getAllReviews,
  getSalesReport,
} = require('./admin.controller');
const { authenticate, authorizeAdmin } = require('../../middleware/auth.middleware');

router.use(authenticate, authorizeAdmin);

router.get('/dashboard', getDashboardStats);
router.get('/reviews', getAllReviews);
router.get('/sales-report', getSalesReport);

module.exports = router;