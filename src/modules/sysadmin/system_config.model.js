const { DataTypes } = require('sequelize');
const sequelize = require('../../config/database');

const SystemConfig = sequelize.define('SystemConfig', {
  key: { type: DataTypes.STRING(100), primaryKey: true },
  value: { type: DataTypes.TEXT },
  updated_by: { type: DataTypes.INTEGER, allowNull: true },
}, { tableName: 'system_configs', timestamps: true });

module.exports = SystemConfig;