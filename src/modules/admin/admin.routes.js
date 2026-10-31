const express = require('express');
const router = express.Router();
const {
  getDashboardStats,
  getAllUsers,
  toggleUserStatus,
  getAllReviews,
  getSalesReport,
  createUser,
  updateUser
} = require('./admin.controller');
const { authenticate, authorizeAdmin, authorizeSysAdmin } = require('../../middleware/auth.middleware');

router.use(authenticate, authorizeAdmin);

router.get('/dashboard', getDashboardStats);
router.get('/users', getAllUsers);
router.put('/users/:id/toggle-status', toggleUserStatus);
router.post('/users', authorizeSysAdmin, createUser);
router.put('/users/:id', authorizeSysAdmin, updateUser);
router.get('/reviews', getAllReviews);
router.get('/sales-report', getSalesReport);

module.exports = router;