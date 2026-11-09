const axios = require('axios');
const FormData = require('form-data');
const { Op } = require('sequelize');
const Product = require('../products/product.model');

const CV_ENDPOINT =
  process.env.CV_ENDPOINT_URL || 'http://10.131.91.104:8001/scan';

const scanImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        message: 'File gambar wajib diupload.',
      });
    }

    const formData = new FormData();
    formData.append('image', req.file.buffer, {
      filename: req.file.originalname || 'scan.jpg',
      contentType: req.file.mimetype,
    });

    const { data } = await axios.post(CV_ENDPOINT, formData, {
      headers: formData.getHeaders(),
      timeout: 120000,
    });

    console.log('HASIL PYTHON CV:', JSON.stringify(data, null, 2));

    const recognizedText = data?.recognized_text || null;
    const confidence = data?.confidence ?? null;
    const aiRecommendations = data?.recommendations || [];

    if (!recognizedText) {
      return res.status(200).json({
        recognizedText: null,
        confidence,
        matchedProduct: null,
        recommendations: [],
        message: data?.message || 'Parfum tidak dikenali.',
      });
    }

    // Cari produk yang terdeteksi di database aplikasi.
    const matchedProduct = await Product.findOne({
      where: {
        is_active: true,
        [Op.or]: [
          { product_name: { [Op.iLike]: `%${recognizedText}%` } },
          { brand: { [Op.iLike]: `%${recognizedText}%` } },
        ],
      },
    });

    // Cocokkan rekomendasi AI dengan produk di database aplikasi.
    const recommendations = [];

    for (const item of aiRecommendations) {
      if (!item.brand || !item.product_name) continue;

      const product = await Product.findOne({
        where: {
          is_active: true,
          brand: { [Op.iLike]: item.brand },
          product_name: { [Op.iLike]: item.product_name },
        },
      });

      if (
        product &&
        product.product_id !== matchedProduct?.product_id &&
        !recommendations.some(
          (p) => p.product_id === product.product_id
        )
      ) {
        recommendations.push(product);
      }
    }

    return res.status(200).json({
      recognizedText,
      confidence,
      matchedProduct: matchedProduct?.toJSON() || null,
      recommendations: recommendations.map((p) => p.toJSON()),
      message: matchedProduct
        ? null
        : 'Teks terdeteksi, tetapi tidak ada parfum yang cocok di katalog.',
    });
  } catch (err) {
    console.error(
      'CV Service Error:',
      err.response?.data || err.message
    );

    const message =
      err.code === 'ECONNABORTED'
        ? 'Pemindaian gambar terlalu lama.'
        : err.code === 'ECONNREFUSED'
          ? 'Layanan pemindaian offline. Pastikan Python CV berjalan.'
          : 'Gagal memproses gambar. Periksa layanan CV dan coba lagi.';

    return res.status(502).json({ message });
  }
};

module.exports = { scanImage };