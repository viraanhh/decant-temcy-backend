const Product = require('../modules/products/product.model');
const Notification = require('../modules/notification/notification.model');
const { restoreStockMl, adjustVials } = require('./stockMl');

// Ambil kembali stok untuk pesanan yang sempat dibatalkan lalu ternyata dibayar
const reserveStock = async (items = []) => {
  for (const item of items) {
    const product = await Product.findByPk(item.product_id);
    if (!product) continue;
    await adjustVials(product, item.size_ml, -item.quantity, item.quantity);
  }
};

// `order` harus sudah memuat items. Aman dipanggil berulang (idempotent).
const applyPaymentStatus = async (order, transactionStatus, fraudStatus) => {
  const previous = order.status;

  if (transactionStatus === 'capture' || transactionStatus === 'settlement') {
    if (fraudStatus === 'accept' || transactionStatus === 'settlement') {
      if (previous === 'pending' || previous === 'cancelled') {
        await order.update({ status: 'paid', paid_at: new Date() });
        if (previous === 'cancelled') await reserveStock(order.items);

        await Notification.create({
          user_id: order.user_id,
          title: 'Pembayaran Berhasil!',
          message: `Pembayaran untuk pesanan ${order.order_code} berhasil dikonfirmasi. Pesanan sedang diproses.`,
          type: 'order'
        });
      }
    }
  } else if (['deny', 'expire', 'cancel'].includes(transactionStatus)) {
    if (previous === 'pending') {
      await order.update({ status: 'cancelled' });
      await restoreStockMl(order.items);

      await Notification.create({
        user_id: order.user_id,
        title: 'Pembayaran Gagal',
        message: `Pembayaran untuk pesanan ${order.order_code} gagal atau kadaluarsa.`,
        type: 'order'
      });
    }
  }

  return { changed: order.status !== previous, status: order.status };
};

module.exports = { applyPaymentStatus };