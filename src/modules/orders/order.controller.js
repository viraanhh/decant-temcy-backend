const Order = require('./order.model');
const OrderItem = require('./order_item.model');
const Cart = require('../cart/cart.model');
const CartItem = require('../cart/cart_item.model');
const Product = require('../products/product.model');
const User = require('../auth/user.model'); // Tambahkan import User
const { snap } = require('../../config/midtrans');

// Generate order code
const generateOrderCode = () => {
  const date = new Date();
  const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `TM-${dateStr}-${random}`;
};

// Checkout (buat order dari cart)
const checkout = async (req, res) => {
  try {
    const {
      shipping_name, shipping_phone, shipping_address, shipping_city, shipping_notes,
      delivery_method = 'delivery',
      courier, courier_service, shipping_cost = 0,
      voucher_code, address_id
    } = req.body;

    // Validasi hanya kalau delivery DAN tidak pakai address_id
    if (delivery_method === 'delivery' && !address_id) {
      if (!shipping_name || !shipping_phone || !shipping_address || !shipping_city) {
        return res.status(400).json({ message: 'Data pengiriman wajib diisi' });
      }
    }

    const cart = await Cart.findOne({
      where: { user_id: req.user.user_id },
      include: [{ model: CartItem, as: 'items' }]
    });

    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ message: 'Keranjang kosong' });
    }

    const subtotal = cart.items.reduce((sum, item) => sum + (item.price * item.quantity), 0);

    // Hitung diskon voucher
    let discount_amount = 0;
    if (voucher_code) {
      const Voucher = require('../vouchers/voucher.model');
      const { Op } = require('sequelize');
      const voucher = await Voucher.findOne({
        where: {
          code: voucher_code.toUpperCase(),
          is_active: true,
          [Op.or]: [{ expired_at: null }, { expired_at: { [Op.gt]: new Date() } }]
        }
      });
      if (voucher && voucher.used_count < voucher.quota && subtotal >= voucher.min_purchase) {
        if (voucher.type === 'percentage') {
          discount_amount = Math.floor(subtotal * (voucher.value / 100));
          if (voucher.max_discount) discount_amount = Math.min(discount_amount, voucher.max_discount);
        } else {
          discount_amount = voucher.value;
        }
        await voucher.increment('used_count');
      }
    }

    const total_price = subtotal + parseInt(shipping_cost) - discount_amount;

    // Ambil data shipping
    let shippingData = {
      shipping_name,
      shipping_phone,
      shipping_address,
      shipping_city,
      shipping_notes: shipping_notes || ''
    };

    // Override kalau pakai address_id
    if (address_id) {
      const Address = require('../addresses/address.model');
      const addr = await Address.findOne({
        where: { address_id, user_id: req.user.user_id }
      });
      if (addr) {
        shippingData = {
          shipping_name: addr.recipient_name,
          shipping_phone: addr.phone,
          shipping_address: addr.detail,
          shipping_city: addr.city,
          shipping_notes: shipping_notes || ''
        };
      } else {
        return res.status(400).json({ message: 'Alamat tidak ditemukan' });
      }
    }

    // Kalau pickup, override shipping data
    if (delivery_method === 'pickup') {
      const user = await User.findByPk(req.user.user_id);
      shippingData = {
        shipping_name: user.full_name,
        shipping_phone: user.phone || '-',
        shipping_address: 'Pickup di toko',
        shipping_city: 'Semarang',
        shipping_notes: ''
      };
    }

    const order = await Order.create({
      user_id: req.user.user_id,
      order_code: generateOrderCode(),
      total_price,
      ...shippingData,
      delivery_method,
      courier: delivery_method === 'delivery' ? courier : null,
      courier_service: delivery_method === 'delivery' ? courier_service : null,
      shipping_cost: delivery_method === 'delivery' ? parseInt(shipping_cost) : 0,
      voucher_code: voucher_code || null,
      discount_amount
    });

    for (const item of cart.items) {
      const product = await Product.findByPk(item.product_id);
      await OrderItem.create({
        order_id: order.order_id,
        product_id: item.product_id,
        product_name: product.product_name,
        brand: product.brand,
        size_ml: item.size_ml,
        quantity: item.quantity,
        price: item.price
      });
    }

    await CartItem.destroy({ where: { cart_id: cart.cart_id } });

    return res.status(201).json({ message: 'Order berhasil dibuat', order });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Get my orders
const getMyOrders = async (req, res) => {
  try {
    const orders = await Order.findAll({
      where: { user_id: req.user.user_id },
      include: [{ model: OrderItem, as: 'items' }],
      order: [['createdAt', 'DESC']]
    });
    return res.status(200).json({ orders });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// Get single order (Ditambahkan include User untuk detail)
const getOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [
        { model: OrderItem, as: 'items' },
        { model: User, as: 'user', attributes: ['user_id', 'full_name', 'email'] }
      ]
    });
    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });
    return res.status(200).json({ order });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// Cancel Order
const cancelOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id }
    });
    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });

    // Hanya bisa cancel kalau masih pending
    if (order.status !== 'pending') {
      return res.status(400).json({ message: 'Pesanan tidak dapat dibatalkan. Hanya pesanan dengan status menunggu pembayaran yang dapat dibatalkan.' });
    }

    await order.update({ status: 'cancelled' });

    // Notifikasi
    const Notification = require('../notification/notification.model');
    await Notification.create({
      user_id: order.user_id,
      title: 'Pesanan Dibatalkan',
      message: `Pesanan ${order.order_code} telah dibatalkan.`,
      type: 'order'
    });

    return res.status(200).json({ message: 'Pesanan berhasil dibatalkan' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Generate Midtrans payment token
const createPayment = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [{ model: OrderItem, as: 'items' }]
    });

    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ message: 'Order sudah dibayar' });
    }

    const user = await User.findByPk(req.user.user_id);

    // Map item produk ke dalam item_details Midtrans
    let itemDetails = order.items.map(item => ({
      id: String(item.product_id),
      price: item.price,
      quantity: item.quantity,
      name: `${item.product_name} (${item.size_ml}ml)`
    }));

    // Tambahkan ongkir ke item_details agar totalnya sama persis dengan gross_amount
    if (order.shipping_cost && order.shipping_cost > 0) {
      itemDetails.push({
        id: 'SHIPPING_COST',
        price: parseInt(order.shipping_cost),
        quantity: 1,
        name: 'Biaya Pengiriman'
      });
    }

    const parameter = {
      transaction_details: {
        order_id: `${order.order_code}-${Date.now()}`,
        gross_amount: order.total_price
      },
      customer_details: {
        first_name: user.full_name,
        email: user.email,
        phone: user.phone || '08000000000'
      },
      item_details: itemDetails,
      enabled_payments: ['qris']
    };

    const transaction = await snap.createTransaction(parameter);

    return res.status(200).json({
      token: transaction.token,
      redirect_url: transaction.redirect_url,
      midtrans_order_id: parameter.transaction_details.order_id
    });
  } catch (err) {
    console.error('Midtrans error:', err);
    return res.status(500).json({ message: 'Gagal membuat pembayaran' });
  }
};

// Upload bukti pembayaran
const uploadPaymentProof = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id }
    });
    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });
    if (order.status !== 'pending') {
      return res.status(400).json({ message: 'Order sudah diproses' });
    }

    if (!req.file) {
      return res.status(400).json({ message: 'File bukti pembayaran wajib diupload' });
    }

    await order.update({
      payment_proof: req.file.filename,
      status: 'paid',
      paid_at: new Date()
    });

    return res.status(200).json({ message: 'Bukti pembayaran berhasil diupload' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Admin: get all orders (Ditambahkan Include User untuk list)
const getAllOrders = async (req, res) => {
  try {
    const { status, page = 1, limit = 10 } = req.query;
    const where = status ? { status } : {};
    const offset = (parseInt(page) - 1) * parseInt(limit);

    const { count, rows } = await Order.findAndCountAll({
      where,
      include: [
        { model: OrderItem, as: 'items' },
        { model: User, as: 'user', attributes: ['user_id', 'full_name', 'email'] }
      ],
      order: [['createdAt', 'DESC']],
      limit: parseInt(limit),
      offset
    });

    return res.status(200).json({ total: count, orders: rows });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// Admin: update status order
const updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const order = await Order.findByPk(req.params.id);
    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });

    await order.update({ status });

    // Kirim notifikasi otomatis
    const Notification = require('../notification/notification.model');
    const statusMessages = {
      paid: { title: 'Pembayaran Dikonfirmasi', message: `Pembayaran pesanan ${order.order_code} telah dikonfirmasi admin.` },
      processing: { title: 'Pesanan Diproses', message: `Pesanan ${order.order_code} sedang diproses oleh tim kami.` },
      shipped: { title: 'Pesanan Dikirim!', message: `Pesanan ${order.order_code} telah dikirim. Segera sampai di tangan kamu!` },
      delivered: { title: 'Pesanan Selesai', message: `Pesanan ${order.order_code} telah diterima. Terima kasih telah berbelanja!` },
      cancelled: { title: 'Pesanan Dibatalkan', message: `Pesanan ${order.order_code} telah dibatalkan.` }
    };

    if (statusMessages[status]) {
      await Notification.create({
        user_id: order.user_id,
        title: statusMessages[status].title,
        message: statusMessages[status].message,
        type: 'order'
      });
    }

    return res.status(200).json({ message: 'Status order berhasil diupdate', order });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  checkout, getMyOrders, getOrder, uploadPaymentProof,
  getAllOrders, updateOrderStatus, createPayment, cancelOrder
};