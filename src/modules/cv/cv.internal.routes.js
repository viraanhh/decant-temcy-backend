const express = require('express');
const router = express.Router();

const { getProductsForCV } = require('./cv.internal.controller');

router.get('/products', (req, res, next) => {
  const apiKey = req.headers['x-api-key'];
  const expectedKey = process.env.CV_API_KEY;

  if (!expectedKey || apiKey !== expectedKey) {
    return res.status(401).json({
      success: false,
      message: 'API Key tidak valid.'
    });
  }

  next();
}, getProductsForCV);

module.exports = router;