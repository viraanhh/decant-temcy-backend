const Order = require('./order.model');
const OrderItem = require('./order_item.model');
const crypto = require('crypto');
const { applyPaymentStatus } = require('../../utils/paymentStatus');

const midtransWebhook = async (req, res) => {
  try {
    const {
      order_id, transaction_status, fraud_status,
      gross_amount, signature_key, status_code
    } = req.body;

    // Verifikasi signature Midtrans
    const serverKey = process.env.MIDTRANS_SERVER_KEY;
    const expectedSignature = crypto
      .createHash('sha512')
      .update(`${order_id}${status_code}${gross_amount}${serverKey}`)
      .digest('hex');

    if (signature_key !== expectedSignature) {
      return res.status(403).json({ message: 'Invalid signature' });
    }

    // order_id Midtrans berformat: TM-YYYYMMDD-XXXX-timestamp
    const orderCode = order_id.split('-').slice(0, 3).join('-');
    const order = await Order.findOne({
      where: { order_code: orderCode },
      include: [{ model: OrderItem, as: 'items' }]
    });
    if (!order) return res.status(404).json({ message: 'Order tidak ditemukan' });

    await applyPaymentStatus(order, transaction_status, fraud_status);
    return res.status(200).json({ message: 'Webhook processed' });
  } catch (err) {
    console.error('Webhook error:', err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { midtransWebhook };