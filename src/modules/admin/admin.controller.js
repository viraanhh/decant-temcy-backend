const User = require('../auth/user.model');
const Product = require('../products/product.model');
const Order = require('../orders/order.model');
const OrderItem = require('../orders/order_item.model');
const Review = require('../reviews/review.model');
const SystemConfig = require('../sysadmin/system_config.model');
const sequelize = require('../../config/database');

// Dashboard stats
const getDashboardStats = async (req, res) => {
  try {
    const totalUsers = await User.count({ where: { role: 'customer' } });
    const totalProducts = await Product.count({ where: { is_active: true } });
    const totalOrders = await Order.count();
    const totalRevenue = await Order.sum('total_price', { where: { status: 'delivered' } });

    const recentOrders = await Order.findAll({
      include: [
        { model: User, as: 'user', attributes: ['full_name', 'email'] },
        { model: OrderItem, as: 'items' }
      ],
      order: [['createdAt', 'DESC']],
      limit: 5
    });

    const ordersByStatus = await Order.findAll({
      attributes: ['status', [sequelize.fn('COUNT', sequelize.col('order_id')), 'count']],
      group: ['status']
    });

    return res.status(200).json({
      stats: {
        totalUsers,
        totalProducts,
        totalOrders,
        totalRevenue: totalRevenue || 0
      },
      recentOrders,
      ordersByStatus
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Get all reviews (admin)
const getAllReviews = async (req, res) => {
  try {
    const { page = 1, limit = 10 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const { count, rows } = await Review.findAndCountAll({
      where: { is_active: true },
      include: [
        { model: User, as: 'user', attributes: ['full_name'] },
        { model: Product, as: 'product', attributes: ['product_name', 'brand'] }
      ],
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit),
      offset
    });

    return res.status(200).json({ total: count, reviews: rows });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// Sales report
const getSalesReport = async (req, res) => {
  try {
    const { start_date, end_date } = req.query;
    const { Op } = require('sequelize');

    const where = { status: 'delivered' };
    if (start_date && end_date) {
      where.createdAt = { [Op.between]: [new Date(start_date), new Date(end_date + 'T23:59:59')] };
    }

    const orders = await Order.findAll({
      where,
      include: [{ model: OrderItem, as: 'items' }],
      order: [['createdAt', 'DESC']]
    });

    const productIds = [...new Set(orders.flatMap((o) => (o.items || []).map((i) => i.product_id)))];
    const products = productIds.length
      ? await Product.findAll({ where: { product_id: productIds }, attributes: ['product_id', 'cost_price_per_ml'] })
      : [];
    const costMap = new Map(products.map((p) => [p.product_id, p.cost_price_per_ml]));

    const plainOrders = orders.map((o) => {
      const data = o.toJSON();
      data.items = (data.items || []).map((it) => ({
        ...it,
        product: { cost_price_per_ml: costMap.get(it.product_id) ?? 0 }
      }));
      return data;
    });

    const totalRevenue = orders.reduce((sum, o) => sum + parseFloat(o.total_price), 0);

    return res.status(200).json({ totalOrders: orders.length, totalRevenue, orders: plainOrders });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// --- KONTAK & SOSMED ---
const getAdminContacts = async (req, res) => {
  try {
    const config = await SystemConfig.findByPk('ADMIN_CONTACTS');
    const data = config && config.value ? JSON.parse(config.value) : { whatsapp: '', instagram: '' };
    return res.status(200).json(data);
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

const updateAdminContacts = async (req, res) => {
  try {
    const { whatsapp, instagram } = req.body;
    await SystemConfig.upsert({
      key: 'ADMIN_CONTACTS',
      value: JSON.stringify({ whatsapp: whatsapp || '', instagram: instagram || '' }),
      updated_by: req.user.user_id
    });
    return res.status(200).json({ message: 'Kontak berhasil diperbarui' });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getDashboardStats, getAllReviews, getSalesReport, getAdminContacts, updateAdminContacts
};