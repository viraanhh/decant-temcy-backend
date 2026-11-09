const express = require('express');
const router = express.Router();

const {
  getActiveVouchers,
  checkVoucher,
  createVoucher,
  getVouchers,
  updateVoucher,
  deleteVoucher,
} = require('./voucher.controller');

const {
  authenticate,
  authorizeAdmin,
} = require('../../middleware/auth.middleware');

// Mendapatkan voucher aktif
router.get('/active', authenticate, getActiveVouchers);

// Mengecek voucher
router.post('/check', authenticate, checkVoucher);

// Admin routes
router.get('/admin', authenticate, authorizeAdmin, getVouchers);
router.post('/admin', authenticate, authorizeAdmin, createVoucher);
router.put('/admin/:id', authenticate, authorizeAdmin, updateVoucher);
router.delete('/admin/:id', authenticate, authorizeAdmin, deleteVoucher);

module.exports = router;