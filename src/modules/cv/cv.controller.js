const axios = require('axios');
const FormData = require('form-data');
const Product = require('../products/product.model');

const CV_ENDPOINT = process.env.CV_ENDPOINT_URL || 'http://localhost:8001/scan';

const scanImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'File gambar wajib diupload (field "image")' });
    }

    const formData = new FormData();
    formData.append('image', req.file.buffer, {
      filename: req.file.originalname || 'scan.jpg',
      contentType: req.file.mimetype,
    });

    const cvResponse = await axios.post(CV_ENDPOINT, formData, {
      headers: formData.getHeaders(),
      timeout: 20000,
    });

    const recognizedText = cvResponse.data?.recognized_text || null;
    const confidence = cvResponse.data?.confidence ?? null;
    const candidates = cvResponse.data?.candidates || [];

    if (!recognizedText) {
      return res.status(200).json({
        recognizedText: null,
        matchedProduct: null,
        recommendations: [],
        message: 'Teks tidak terbaca dari gambar, coba foto ulang dengan pencahayaan lebih baik',
      });
    }

    const { Op } = require('sequelize');

    const matchedProduct = await Product.findOne({
      where: {
        is_active: true,
        [Op.or]: [
          { product_name: { [Op.iLike]: `%${recognizedText}%` } },
          { brand: { [Op.iLike]: `%${recognizedText}%` } },
        ],
      },
    });

    let recommendations = [];
    if (candidates.length > 0) {
      const candidateNames = candidates.map((c) => c.text).filter(Boolean);
      if (candidateNames.length > 0) {
        const matches = await Product.findAll({
          where: {
            is_active: true,
            [Op.or]: candidateNames.map((name) => ({
              product_name: { [Op.iLike]: `%${name}%` },
            })),
          },
          limit: 5,
        });
        recommendations = matches.map((p) => p.toJSON());
      }
    }

    return res.status(200).json({
      recognizedText,
      confidence,
      matchedProduct: matchedProduct ? matchedProduct.toJSON() : null,
      recommendations,
    });
  } catch (err) {
    console.error('CV Service Error:', err?.response?.data || err.message);

    let fallbackMessage = 'Layanan pemindaian sedang tidak tersedia, coba lagi nanti.';
    if (err.code === 'ECONNABORTED') {
      fallbackMessage = 'Pemindaian gambar terlalu lama, coba lagi.';
    } else if (err.code === 'ECONNREFUSED') {
      fallbackMessage = 'Layanan pemindaian sedang offline, coba beberapa saat lagi.';
    }

    return res.status(200).json({
      recognizedText: null,
      matchedProduct: null,
      recommendations: [],
      message: fallbackMessage,
    });
  }
};

module.exports = { scanImage };