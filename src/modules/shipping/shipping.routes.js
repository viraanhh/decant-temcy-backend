const express = require('express');
const router = express.Router();
const { authenticate, authorizeAdmin } = require('../../middleware/auth.middleware');

const {
  destinations,
  cost,
  getCouriers,
  getAdminCouriers,
  toggleCourier
} = require('./shipping.controller');

router.get('/destinations', destinations);
router.post('/cost', cost);

// Pengaturan Kurir
router.get('/couriers', getCouriers); // Pelanggan
router.get('/admin/couriers', authenticate, authorizeAdmin, getAdminCouriers); // Admin
router.put('/admin/couriers/:code/toggle', authenticate, authorizeAdmin, toggleCourier); // Admin

module.exports = router;