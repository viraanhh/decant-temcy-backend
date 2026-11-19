const express = require('express');
const router = express.Router();
const {
  getDashboardStats,
  getAllReviews,
  getSalesReport,
  getAdminContacts,
  updateAdminContacts,
} = require('./admin.controller');
const { authenticate, authorizeAdmin } = require('../../middleware/auth.middleware');

// Rute publik (bisa diakses customer maupun admin tanpa harus role admin)
router.get('/public-contacts', getAdminContacts);

// Semua rute di bawah ini wajib login sebagai Admin
router.use(authenticate, authorizeAdmin);

router.get('/dashboard', getDashboardStats);
router.get('/reviews', getAllReviews);
router.get('/sales-report', getSalesReport);
router.put('/contacts', updateAdminContacts);

module.exports = router;