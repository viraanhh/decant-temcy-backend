const axios = require('axios');
const FormData = require('form-data');
const Product = require('../products/product.model');

// Pola env var disamakan dengan chatbot.controller.js (AI_ENDPOINT_URL)
// supaya konsisten: satu variabel per layanan AI eksternal.
const CV_ENDPOINT = process.env.CV_ENDPOINT_URL || 'http://localhost:8001/scan';

/**
 * POST /api/cv/scan
 *
 * Terima 1 file gambar (multipart/form-data, field "image") dari mobile,
 * teruskan ke server Python (EasyOCR + fuzzy matching, dst — dikerjakan
 * terpisah oleh proses CV, bukan di sini). Node.js di sini TIDAK melakukan
 * OCR/CV apa pun — murni proxy + pencocokan hasil OCR ke tabel Product.
 *
 * Kontrak yang diharapkan dari server Python (bisa disesuaikan kalau
 * implementasi Python aktualnya beda — sesuaikan bagian mapping di bawah):
 * {
 *   recognized_text: "Above The Cloud",
 *   confidence: 0.87,
 *   candidates: [ { text: "Above The Cloud", score: 0.91 }, ... ]
 * }
 */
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
      timeout: 20000, // OCR bisa lebih lambat dari chat biasa, kasih ruang lebih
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

    // Pencocokan ke database dilakukan di Node.js (bukan di server Python),
    // supaya server CV cukup fokus urus OCR + fuzzy match nama saja, dan
    // logika bisnis "produk mana yang valid/aktif" tetap satu sumber (di sini).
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

    // Rekomendasi tambahan: kalau ada beberapa kandidat dari fuzzy matching
    // server Python, coba cocokkan tiap kandidat ke produk juga (buat
    // ditampilkan sebagai "mungkin maksud kamu...").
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

    // Sengaja balikin 200 (bukan 500) supaya mobile tetap bisa nampilkan
    // pesan yang jelas ke user, bukan generic network error — sama seperti
    // pola fallback di chatbot.controller.js.
    return res.status(200).json({
      recognizedText: null,
      matchedProduct: null,
      recommendations: [],
      message: fallbackMessage,
    });
  }
};

module.exports = { scanImage };