const express = require('express');
const multer = require('multer');
const router = express.Router();
const { scanImage } = require('./cv.controller');
const { authenticate } = require('../../middleware/auth.middleware');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.post('/scan', authenticate, upload.single('image'), scanImage);

module.exports = router;