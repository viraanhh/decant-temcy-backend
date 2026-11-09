const { DataTypes } = require('sequelize');
const sequelize = require('../../config/database');
const User = require('../auth/user.model');

const Order = sequelize.define('Order', {
  order_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  user_id: { type: DataTypes.INTEGER, allowNull: false, references: { model: User, key: 'user_id' } },
  order_code: { type: DataTypes.STRING(50), unique: true },
  status: { 
    type: DataTypes.ENUM('pending', 'paid', 'processing', 'shipped', 'delivered', 'cancelled'),
    defaultValue: 'pending'
  },
  total_price: { type: DataTypes.INTEGER, allowNull: false },
  shipping_name: { type: DataTypes.STRING(100) },
  shipping_phone: { type: DataTypes.STRING(20) },
  shipping_address: { type: DataTypes.TEXT },
  shipping_city: { type: DataTypes.STRING(100) },
  shipping_notes: { type: DataTypes.TEXT },
  payment_method: { type: DataTypes.STRING(50), defaultValue: 'QRIS' },
  payment_proof: { type: DataTypes.STRING(255) },
  delivery_method: { type: DataTypes.ENUM('delivery', 'pickup'), defaultValue: 'delivery' },
  pickup_store_id: { type: DataTypes.INTEGER, allowNull: true },
  midtrans_order_id: { type: DataTypes.STRING(100), allowNull: true },
  payment_token: { type: DataTypes.STRING(100), allowNull: true },
  payment_redirect_url: { type: DataTypes.TEXT, allowNull: true },
  payment_expires_at: { type: DataTypes.DATE, allowNull: true },
  courier: { type: DataTypes.STRING(50), allowNull: true },
  courier_service: { type: DataTypes.STRING(50), allowNull: true },
  shipping_cost: { type: DataTypes.INTEGER, defaultValue: 0 },
  tracking_number: { type: DataTypes.STRING(100), allowNull: true },
  voucher_code: { type: DataTypes.STRING(50), allowNull: true },
  discount_amount: { type: DataTypes.INTEGER, defaultValue: 0 },
  paid_at: { type: DataTypes.DATE }
}, { tableName: 'orders', timestamps: true });

Order.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
User.hasMany(Order, { foreignKey: 'user_id', as: 'orders' });

module.exports = Order;