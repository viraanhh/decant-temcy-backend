const Product = require('../products/product.model');

const getProductsForCV = async (req, res) => {
  try {
    const products = await Product.findAll({
      where: {
        is_active: true
      },
      attributes: [
        'product_id',
        'brand',
        'product_name',
        'gender',
        'top_notes',
        'middle_notes',
        'base_notes',
        'main_accords',
        'description',
        'is_active'
      ],
      order: [['product_id', 'ASC']]
    });

    return res.status(200).json({
      success: true,
      total: products.length,
      data: products
    });
  } catch (error) {
    console.error('Internal CV Products Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Gagal mengambil data produk.'
    });
  }
};

module.exports = { getProductsForCV };