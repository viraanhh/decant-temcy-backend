const { Op } = require('sequelize');
const Product = require('./product.model');
const reloadCVData = require('../cv/cv.reload.service');

const LOW_STOCK_ML = 20; // sisa ml sampai angka ini dianggap menipis
const stockOf = (p) => parseFloat(p.stock_ml) || 0;

// Tempelkan rata-rata rating dan jumlah ulasan aktif ke tiap produk
const withRatings = async (rows) => {
  if (rows.length === 0) return [];

  const Review = require('../reviews/review.model');
  const reviews = await Review.findAll({
    where: {
      is_active: true,
      product_id: rows.map((p) => p.product_id)
    },
    attributes: ['product_id', 'rating'],
    raw: true
  });

  const agg = {};

  reviews.forEach((r) => {
    agg[r.product_id] = agg[r.product_id] || { sum: 0, n: 0 };
    agg[r.product_id].sum += r.rating;
    agg[r.product_id].n += 1;
  });

  return rows.map((p) => {
    const a = agg[p.product_id];

    return {
      ...p.toJSON(),
      avg_rating: a ? Math.round((a.sum / a.n) * 10) / 10 : 0,
      review_count: a ? a.n : 0
    };
  });
};

// Atur sisa stok (ml) produk (admin)
const updateStock = async (req, res) => {
  try {
    const raw = req.body.stock_ml;
    const ml = Number(raw);
    
    if (raw === undefined || raw === null || raw === '' || !Number.isFinite(ml) || ml < 0) {
      return res.status(400).json({ message: 'Stok (ml) tidak valid' });
    }

    const product = await Product.findByPk(req.params.id);
    if (!product) return res.status(404).json({ message: 'Produk tidak ditemukan' });

    await product.update({
      stock_ml: ml,
      stock_ml_initial: Math.max(parseFloat(product.stock_ml_initial) || 0, ml)
    });
    
    return res.status(200).json({ message: 'Stok berhasil diperbarui', product });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Daftar produk untuk inventori (admin, termasuk produk nonaktif)
const getAllProductsAdmin = async (req, res) => {
  try {
    const { search, stock } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 15, 500);

    const where = {};
    if (search) {
      where[Op.or] = [
        { product_name: { [Op.iLike]: `%${search}%` } },
        { brand: { [Op.iLike]: `%${search}%` } },
      ];
    }

    const all = await Product.findAll({
      where,
      order: [['brand', 'ASC'], ['product_name', 'ASC']],
    });

    // Habis = kurang dari 1 ml. Menipis = 1 sampai LOW_STOCK_ML. Aman = di atasnya.
    const summary = {
      habis: all.filter((p) => stockOf(p) < 1).length,
      menipis: all.filter((p) => stockOf(p) >= 1 && stockOf(p) <= LOW_STOCK_ML).length,
      aman: all.filter((p) => stockOf(p) > LOW_STOCK_ML).length,
    };

    const filters = {
      habis: (p) => stockOf(p) < 1,
      menipis: (p) => stockOf(p) >= 1 && stockOf(p) <= LOW_STOCK_ML,
      restock: (p) => stockOf(p) <= LOW_STOCK_ML,
      aman: (p) => stockOf(p) > LOW_STOCK_ML,
    };
    
    const filtered = filters[stock] ? all.filter(filters[stock]) : all;

    return res.status(200).json({
      total: filtered.length,
      page,
      totalPages: Math.max(Math.ceil(filtered.length / limit), 1),
      products: filtered.slice((page - 1) * limit, page * limit),
      summary,
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const getProducts = async (req, res) => {
  try {
    const {
      search,
      gender,
      concentration,
      main_accords,
      min_price,
      max_price,
      min_rating,
      sort,
      page = 1,
      limit = 12
    } = req.query;

    const where = { is_active: true };

    if (search) {
      where[Op.or] = [
        { product_name: { [Op.iLike]: `%${search}%` } },
        { brand: { [Op.iLike]: `%${search}%` } },
        { main_accords: { [Op.iLike]: `%${search}%` } }
      ];
    }

    if (gender) where.gender = gender;
    if (concentration) where.concentration = concentration;

    if (main_accords) {
      where.main_accords = { [Op.iLike]: `%${main_accords}%` };
    }

    if (min_price) {
      where.price_1ml = { [Op.gte]: parseInt(min_price) };
    }

    if (max_price) {
      where.price_1ml = {
        ...where.price_1ml,
        [Op.lte]: parseInt(max_price)
      };
    }

    // Filter rating: rata-rata ulasan aktif >= min_rating
    const minRating = parseFloat(min_rating);

    if (!Number.isNaN(minRating) && minRating > 0) {
      const Review = require('../reviews/review.model');

      const reviews = await Review.findAll({
        where: { is_active: true },
        attributes: ['product_id', 'rating'],
        raw: true
      });

      const agg = {};

      reviews.forEach((r) => {
        agg[r.product_id] = agg[r.product_id] || { sum: 0, n: 0 };
        agg[r.product_id].sum += r.rating;
        agg[r.product_id].n += 1;
      });

      const ids = Object.keys(agg)
        .filter((id) => agg[id].sum / agg[id].n >= minRating)
        .map(Number);

      where.product_id = { [Op.in]: ids };
    }

    const order = [];

    if (sort === 'terlaris') {
      order.push(['sold_count', 'DESC']);
    } else if (sort === 'termurah') {
      order.push(['price_1ml', 'ASC']);
    } else if (sort === 'termahal') {
      order.push(['price_1ml', 'DESC']);
    } else {
      order.push(['createdAt', 'DESC']);
    }

    const offset = (parseInt(page) - 1) * parseInt(limit);

    const { count, rows } = await Product.findAndCountAll({
      where,
      order,
      attributes: { exclude: ['cost_price_per_ml'] },
      limit: parseInt(limit),
      offset
    });

    return res.status(200).json({
      total: count,
      page: parseInt(page),
      totalPages: Math.ceil(count / parseInt(limit)),
      products: await withRatings(rows)
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const getProduct = async (req, res) => {
  try {
    const product = await Product.findOne({
      where: {
        product_id: req.params.id,
        is_active: true
      },
      attributes: { exclude: ['cost_price_per_ml'] }
    });

    if (!product) {
      return res.status(404).json({
        message: 'Produk tidak ditemukan'
      });
    }

    return res.status(200).json({ product });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// Tambah produk dan reload dataset CV
const createProduct = async (req, res) => {
  try {
    const product = await Product.create({
      ...req.body,
      image_filename: req.file ? req.file.filename : 'default.png'
    });

    // Reload CV tanpa menggagalkan penyimpanan produk
    reloadCVData();

    return res.status(201).json({
      message: 'Produk berhasil ditambahkan',
      product
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Update produk dan reload dataset CV
const updateProduct = async (req, res) => {
  try {
    const product = await Product.findByPk(req.params.id);

    if (!product) {
      return res.status(404).json({
        message: 'Produk tidak ditemukan'
      });
    }

    await product.update({
      ...req.body,
      ...(req.file && { image_filename: req.file.filename })
    });

    // Reload CV tanpa menggagalkan update produk
    reloadCVData();

    return res.status(200).json({
      message: 'Produk berhasil diupdate',
      product
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Nonaktifkan produk dan reload dataset CV
const deleteProduct = async (req, res) => {
  try {
    const product = await Product.findByPk(req.params.id);

    if (!product) {
      return res.status(404).json({
        message: 'Produk tidak ditemukan'
      });
    }

    await product.update({ is_active: false });

    // Reload CV tanpa menggagalkan penonaktifan produk
    reloadCVData();

    return res.status(200).json({
      message: 'Produk berhasil dihapus'
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getProducts,
  getProduct,
  createProduct,
  updateProduct,
  deleteProduct,
  updateStock,
  getAllProductsAdmin
};