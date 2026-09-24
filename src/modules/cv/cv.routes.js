const express = require('express');
const multer = require('multer');
const router = express.Router();
const { scanImage } = require('./cv.controller');
const { authenticate } = require('../../middleware/auth.middleware');

// memoryStorage dipakai karena file gambar cuma numpang lewat (diteruskan ke
// server Python), TIDAK disimpan permanen ke folder uploads/ seperti foto
// produk — jadi tidak perlu diskStorage/multer config custom.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB, cukup untuk foto kamera HP terkompresi
});

router.post('/scan', authenticate, upload.single('image'), scanImage);

module.exports = router;