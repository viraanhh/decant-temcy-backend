const { DataTypes } = require('sequelize');
const sequelize = require('../../config/database');

const SystemLog = sequelize.define('SystemLog', {
  log_id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  level: { type: DataTypes.STRING(10), allowNull: false, defaultValue: 'info' },
  message: { type: DataTypes.TEXT, allowNull: false },
  source: { type: DataTypes.STRING(50) },
  user_id: { type: DataTypes.INTEGER },
  metadata: { type: DataTypes.JSONB },
}, { tableName: 'system_logs', timestamps: true, updatedAt: false });

module.exports = SystemLog;