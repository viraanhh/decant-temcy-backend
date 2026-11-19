const Order = require('./order.model');
const OrderItem = require('./order_item.model');
const Cart = require('../cart/cart.model');
const CartItem = require('../cart/cart_item.model');
const Product = require('../products/product.model');
const User = require('../auth/user.model');
const { snap } = require('../../config/midtrans');
const { checkStockMl, deductStockMl, restoreStockMl } = require('../../utils/stockMl');

const { applyPaymentStatus } = require('../../utils/paymentStatus');

const PAYMENT_FINISH_URL = process.env.PAYMENT_FINISH_URL || 'https://decanttemcy.app/payment/finish';
const PAID_STATUSES = ['paid', 'processing', 'shipped', 'delivered'];
const PAYMENT_EXPIRY_MINUTES = 15; // Diubah dari 60 menjadi 15 menit

const generateOrderCode = () => {
  const date = new Date();
  const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `TM-${dateStr}-${random}`;
};

const checkout = async (req, res) => {
  try {
    const {
      shipping_name, shipping_phone, shipping_address, shipping_city, shipping_notes,
      delivery_method = 'delivery',
      courier, courier_service, shipping_cost = 0,
      voucher_code, address_id, pickup_store_id, cart_item_ids
    } = req.body;

    if (!['delivery', 'pickup'].includes(delivery_method)) {
      return res.status(400).json({ message: 'Metode pengiriman tidak valid' });
    }

    // Validasi jika kurir sedang dinonaktifkan admin
    if (delivery_method === 'delivery' && courier) {
      const SystemConfig = require('../sysadmin/system_config.model');
      const config = await SystemConfig.findByPk('DISABLED_COURIERS');
      let disabled = [];

      if (config && config.value) {
        try {
          disabled = JSON.parse(config.value);
        } catch (e) {}
      }

      if (disabled.includes(String(courier).toLowerCase())) {
        return res.status(400).json({
          message: 'Kurir sedang tidak tersedia saat ini, silakan pilih kurir lain.'
        });
      }
    }

    if (delivery_method === 'delivery' && !address_id) {
      if (!shipping_name || !shipping_phone || !shipping_address || !shipping_city) {
        return res.status(400).json({ message: 'Data pengiriman wajib diisi' });
      }
    }

    let pickupStore = null;
    if (delivery_method === 'pickup') {
      const Store = require('../stores/store.model');
      pickupStore = pickup_store_id
        ? await Store.findOne({ where: { store_id: pickup_store_id, is_active: true } })
        : await Store.findOne({ where: { is_active: true }, order: [['store_id', 'ASC']] });

      if (!pickupStore) {
        return res.status(400).json({
          message: pickup_store_id
            ? 'Store pickup tidak ditemukan atau sedang tidak aktif'
            : 'Belum ada store aktif untuk pickup'
        });
      }
    }

    const cart = await Cart.findOne({
      where: { user_id: req.user.user_id },
      include: [{ model: CartItem, as: 'items' }]
    });

    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ message: 'Keranjang kosong' });
    }

    const pk = CartItem.primaryKeyAttribute;
    let checkoutItems = cart.items;

    if (Array.isArray(cart_item_ids) && cart_item_ids.length > 0) {
      const wanted = cart_item_ids.map(String);
      checkoutItems = cart.items.filter((i) => wanted.includes(String(i[pk])));

      if (checkoutItems.length === 0) {
        return res.status(400).json({ message: 'Produk yang dipilih tidak ditemukan di keranjang' });
      }
    }

    // Cek sisa ml cukup sebelum voucher dipakai
    const stockError = await checkStockMl(checkoutItems);
    if (stockError) {
      return res.status(400).json({ message: stockError });
    }

    let shippingData;

    if (delivery_method === 'pickup') {
      const user = await User.findByPk(req.user.user_id);
      shippingData = {
        shipping_name: user.full_name,
        shipping_phone: user.phone || '-',
        shipping_address: `Pickup di ${pickupStore.name} — ${pickupStore.address}`,
        shipping_city: pickupStore.city,
        shipping_notes: shipping_notes || ''
      };
    } else if (address_id) {
      const Address = require('../addresses/address.model');
      const addr = await Address.findOne({
        where: { address_id, user_id: req.user.user_id }
      });

      if (!addr) {
        return res.status(400).json({ message: 'Alamat tidak ditemukan' });
      }

      shippingData = {
        shipping_name: addr.recipient_name,
        shipping_phone: addr.phone,
        shipping_address: addr.detail,
        shipping_city: addr.city,
        shipping_notes: shipping_notes || ''
      };
    } else {
      shippingData = {
        shipping_name,
        shipping_phone,
        shipping_address,
        shipping_city,
        shipping_notes: shipping_notes || ''
      };
    }

    const shippingCostValue = delivery_method === 'delivery'
      ? (parseInt(shipping_cost) || 0)
      : 0;

    const subtotal = checkoutItems.reduce(
      (sum, item) => sum + (item.price * item.quantity), 0
    );

    let discount_amount = 0;

    if (voucher_code) {
      const Voucher = require('../vouchers/voucher.model');
      const { Op } = require('sequelize');

      const voucher = await Voucher.findOne({
        where: {
          code: voucher_code.toUpperCase(),
          is_active: true,
          [Op.or]: [
            { expired_at: null },
            { expired_at: { [Op.gt]: new Date() } }
          ]
        }
      });

      if (voucher && voucher.used_count < voucher.quota && subtotal >= voucher.min_purchase) {
        if (voucher.type === 'percentage') {
          discount_amount = Math.floor(subtotal * (voucher.value / 100));
          if (voucher.max_discount) {
            discount_amount = Math.min(discount_amount, voucher.max_discount);
          }
        } else {
          discount_amount = voucher.value;
        }

        await voucher.increment('used_count');
      }
    }

    const total_price = subtotal + shippingCostValue - discount_amount;

    const order = await Order.create({
      user_id: req.user.user_id,
      order_code: generateOrderCode(),
      total_price,
      ...shippingData,
      delivery_method,
      pickup_store_id: pickupStore ? pickupStore.store_id : null,
      courier: delivery_method === 'delivery' ? courier : null,
      courier_service: delivery_method === 'delivery' ? courier_service : null,
      shipping_cost: shippingCostValue,
      voucher_code: voucher_code || null,
      discount_amount
    });

    for (const item of checkoutItems) {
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

      // Kurangi sisa ml
      await deductStockMl([item]);
    }

    await CartItem.destroy({
      where: {
        cart_id: cart.cart_id,
        [pk]: checkoutItems.map((i) => i[pk])
      }
    });

    return res.status(201).json({
      message: 'Order berhasil dibuat',
      order
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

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

const getOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [
        { model: OrderItem, as: 'items' },
        { model: User, as: 'user', attributes: ['user_id', 'full_name', 'email'] }
      ]
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

    const data = order.toJSON();

    if (order.pickup_store_id) {
      const Store = require('../stores/store.model');
      data.pickup_store = await Store.findByPk(order.pickup_store_id, {
        attributes: ['store_id', 'name', 'city', 'address', 'phone', 'maps_url']
      });
    }

    return res.status(200).json({ order: data });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

const cancelOrder = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [{ model: OrderItem, as: 'items' }]
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

    // Hanya bisa cancel kalau masih pending
    if (order.status !== 'pending') {
      return res.status(400).json({
        message: 'Pesanan tidak dapat dibatalkan. Hanya pesanan dengan status menunggu pembayaran yang dapat dibatalkan.'
      });
    }

    await order.update({ status: 'cancelled' });
    await restoreStockMl(order.items);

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

// Generate / lanjutkan pembayaran Midtrans (Snap, QRIS)
const createPayment = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [{ model: OrderItem, as: 'items' }]
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

    if (order.status !== 'pending') {
      return res.status(400).json({
        message: 'Pesanan ini sudah dibayar atau tidak bisa dibayar lagi'
      });
    }

    // Lanjutkan pembayaran: pakai ulang transaksi yang masih berlaku
    if (
      order.payment_redirect_url &&
      order.payment_expires_at &&
      new Date(order.payment_expires_at) > new Date()
    ) {
      return res.status(200).json({
        token: order.payment_token,
        redirect_url: order.payment_redirect_url,
        midtrans_order_id: order.midtrans_order_id,
        reused: true
      });
    }

    // Periksa transaksi lama
    if (order.midtrans_order_id) {
      try {
        const prev = await snap.transaction.status(order.midtrans_order_id);
        await applyPaymentStatus(order, prev.transaction_status, prev.fraud_status);
      } catch (err) {
        // 404: metode bayar belum pernah dipilih
      }

      if (order.status !== 'pending') {
        return res.status(400).json({
          message: 'Pesanan ini sudah dibayar atau tidak bisa dibayar lagi'
        });
      }
    }

    const user = await User.findByPk(req.user.user_id);

    const itemDetails = order.items.map((item) => ({
      id: String(item.product_id),
      price: item.price,
      quantity: item.quantity,
      name: `${item.product_name} (${item.size_ml}ml)`.slice(0, 50)
    }));

    if (order.shipping_cost && order.shipping_cost > 0) {
      itemDetails.push({
        id: 'SHIPPING_COST',
        price: parseInt(order.shipping_cost),
        quantity: 1,
        name: 'Biaya Pengiriman'
      });
    }

    if (order.discount_amount && order.discount_amount > 0) {
      itemDetails.push({
        id: 'VOUCHER_DISCOUNT',
        price: -parseInt(order.discount_amount),
        quantity: 1,
        name: `Diskon voucher ${order.voucher_code || ''}`.trim().slice(0, 50)
      });
    }

    const midtransOrderId = `${order.order_code}-${Date.now()}`;

    const parameter = {
      transaction_details: {
        order_id: midtransOrderId,
        gross_amount: order.total_price
      },
      customer_details: {
        first_name: user.full_name,
        email: user.email,
        phone: user.phone || '08000000000'
      },
      item_details: itemDetails,
      enabled_payments: ['other_qris', 'gopay'],
      expiry: {
        unit: 'minutes',
        duration: PAYMENT_EXPIRY_MINUTES
      },
      callbacks: { finish: PAYMENT_FINISH_URL }
    };

    const transaction = await snap.createTransaction(parameter);

    await order.update({
      midtrans_order_id: midtransOrderId,
      payment_token: transaction.token,
      payment_redirect_url: transaction.redirect_url,
      payment_expires_at: new Date(Date.now() + PAYMENT_EXPIRY_MINUTES * 60 * 1000)
    });

    return res.status(200).json({
      token: transaction.token,
      redirect_url: transaction.redirect_url,
      midtrans_order_id: midtransOrderId
    });
  } catch (err) {
    console.error('Midtrans error:', err?.ApiResponse || err.message || err);
    return res.status(500).json({ message: 'Gagal membuat pembayaran' });
  }
};

// Cek status pembayaran ke Midtrans
const getPaymentStatus = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id },
      include: [{ model: OrderItem, as: 'items' }]
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

    let midtrans = null;

    if (order.status === 'pending' && order.midtrans_order_id) {
      try {
        midtrans = await snap.transaction.status(order.midtrans_order_id);
        await applyPaymentStatus(order, midtrans.transaction_status, midtrans.fraud_status);
      } catch (err) {
        const notFound = err?.httpStatusCode == 404 ||
          String(err?.message || '').includes('404');

        if (!notFound) {
          console.error('Midtrans status error:', err?.message || err);
        }
      }
    }

    // Batas waktu lewat tapi masih pending
    if (
      order.status === 'pending' &&
      order.payment_expires_at &&
      new Date(order.payment_expires_at).getTime() + 60 * 1000 < Date.now()
    ) {
      await applyPaymentStatus(order, 'expire');
    }

    const base = snap.apiConfig?.isProduction
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com';

    return res.status(200).json({
      status: order.status,
      paid: PAID_STATUSES.includes(order.status),
      transaction_status: midtrans?.transaction_status || null,
      qr_url: midtrans?.transaction_id && order.status === 'pending'
        ? `${base}/v2/qris/${midtrans.transaction_id}/qr-code`
        : null,
      expires_at: order.payment_expires_at || null
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const uploadPaymentProof = async (req, res) => {
  try {
    const order = await Order.findOne({
      where: { order_id: req.params.id, user_id: req.user.user_id }
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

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

const updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const allowed = ['pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled'];

    if (!allowed.includes(status)) {
      return res.status(400).json({ message: 'Status tidak valid' });
    }

    const order = await Order.findByPk(req.params.id, {
      include: [{ model: OrderItem, as: 'items' }]
    });

    if (!order) {
      return res.status(404).json({ message: 'Order tidak ditemukan' });
    }

    const previousStatus = order.status;

    // Pesanan batal sudah mengembalikan stok
    if (previousStatus === 'cancelled' && status !== 'cancelled') {
      return res.status(400).json({
        message: 'Pesanan yang sudah dibatalkan tidak dapat diubah lagi'
      });
    }

    await order.update({ status });

    // Batal -> kembalikan stok vial
    if (status === 'cancelled' && previousStatus !== 'cancelled') {
      await restoreStockMl(order.items);
    }

    // Kirim notifikasi otomatis
    const Notification = require('../notification/notification.model');
    const isPickup = order.delivery_method === 'pickup';

    const statusMessages = {
      paid: {
        title: 'Pembayaran Dikonfirmasi',
        message: `Pembayaran pesanan ${order.order_code} telah dikonfirmasi admin.`
      },
      processing: {
        title: 'Pesanan Diproses',
        message: `Pesanan ${order.order_code} sedang diproses oleh tim kami.`
      },
      shipped: isPickup
        ? {
            title: 'Pesanan Siap Diambil!',
            message: `Pesanan ${order.order_code} sudah siap diambil di toko. Hubungi store untuk konfirmasi waktu pengambilan.`
          }
        : {
            title: 'Pesanan Dikirim!',
            message: `Pesanan ${order.order_code} telah dikirim. Segera sampai di tangan kamu!`
          },
      delivered: {
        title: 'Pesanan Selesai',
        message: `Pesanan ${order.order_code} telah diterima. Terima kasih telah berbelanja!`
      },
      cancelled: {
        title: 'Pesanan Dibatalkan',
        message: `Pesanan ${order.order_code} telah dibatalkan.`
      }
    };

    if (statusMessages[status]) {
      await Notification.create({
        user_id: order.user_id,
        title: statusMessages[status].title,
        message: statusMessages[status].message,
        type: 'order'
      });
    }

    return res.status(200).json({
      message: 'Status order berhasil diupdate',
      order
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  checkout,
  getMyOrders,
  getOrder,
  uploadPaymentProof,
  getAllOrders,
  updateOrderStatus,
  createPayment,
  cancelOrder,
  getPaymentStatus
};