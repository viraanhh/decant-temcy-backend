const User = require('../auth/user.model');
const SystemConfig = require('./system_config.model');
const SystemLog = require('./system_log.model');
const bcrypt = require('bcryptjs');
const axios = require('axios');
const nodemailer = require('nodemailer');
const sequelize = require('../../config/database');
const { Op } = require('sequelize');
const os = require('os');

const MASK = '••••••••';
const ROLES = ['customer', 'admin', 'sysadmin'];
const CONFIG_KEYS = [
  'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY',
];
const AI_ENDPOINT = process.env.AI_ENDPOINT_URL || 'http://localhost:8000/chat';
const isSecret = (key) => /PASS|SECRET|API_KEY/.test(key);

// ===== HELPER =====
const getConfig = async (key, fallback = null) => {
  try {
    const row = await SystemConfig.findOne({ where: { key } });
    return row?.value || fallback;
  } catch {
    return fallback;
  }
};

const saveLog = async (level, message, source = null, userId = null, metadata = null) => {
  try {
    await SystemLog.create({ level, message, source, user_id: userId, metadata });
  } catch {}
};

const withTimeout = (promise, ms, label) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timeout`)), ms)),
  ]);

const buildTransporter = async () => {
  const host = await getConfig('SMTP_HOST', process.env.SMTP_HOST);
  const port = await getConfig('SMTP_PORT', process.env.SMTP_PORT);
  const user = await getConfig('SMTP_USER', process.env.SMTP_USER);
  const pass = await getConfig('SMTP_PASS', process.env.SMTP_PASS);
  return nodemailer.createTransport({
    host, port: parseInt(port), secure: false,
    auth: { user, pass },
    connectionTimeout: 8000, greetingTimeout: 8000,
  });
};

// Cukup cek server AI menjawab (status HTTP apa pun), tanpa memanggil model
const pingAi = async () => {
  const url = new URL(AI_ENDPOINT);
  await axios.get(url.origin, { timeout: 5000, validateStatus: () => true });
};

// Hapus field sensitif sebelum dikirim ke client
const safeUser = (user) => {
  const data = user.toJSON ? user.toJSON() : { ...user };
  delete data.password;
  delete data.google_id;
  delete data.reset_token;
  delete data.reset_token_expires;
  return data;
};

// Re-autentikasi untuk aksi kritis: kirim response error & return false kalau gagal
const requireReauth = async (req, res) => {
  const { sysadmin_password } = req.body;
  if (!sysadmin_password) {
    res.status(400).json({ message: 'Password Administrator Sistem wajib diisi untuk aksi ini' });
    return false;
  }
  const me = await User.findByPk(req.user.user_id);
  const ok = me && me.password && (await bcrypt.compare(sysadmin_password, me.password));
  if (!ok) {
    res.status(403).json({ message: 'Password Administrator Sistem tidak valid' });
    return false;
  }
  return true;
};

const isSelf = (req) => String(req.params.id) === String(req.user.user_id);

// ===== MONITORING =====
const getSystemStatus = async (req, res) => {
  try {
    const checkDb = async () => {
      try {
        const start = Date.now();
        await sequelize.authenticate();
        return { status: 'online', latency: `${Date.now() - start}ms` };
      } catch {
        return { status: 'offline' };
      }
    };
    const checkSmtp = async () => {
      try {
        const t = await buildTransporter();
        await withTimeout(t.verify(), 9000, 'SMTP');
        return { status: 'online' };
      } catch {
        return { status: 'offline' };
      }
    };
    const checkAi = async () => {
      try {
        await pingAi();
        return { status: 'online' };
      } catch {
        return { status: 'offline' };
      }
    };

    const [database, smtp, ai_service] = await Promise.all([checkDb(), checkSmtp(), checkAi()]);

    const secs = Math.floor(process.uptime());
    const uptime = `${Math.floor(secs / 3600)}j ${Math.floor((secs % 3600) / 60)}m`;
    const memUsed = Math.round((os.totalmem() - os.freemem()) / 1024 / 1024);
    const memTotal = Math.round(os.totalmem() / 1024 / 1024);

    let activeUsers = 0;
    if (User.rawAttributes.last_login_at) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      activeUsers = await User.count({ where: { last_login_at: { [Op.gte]: today } } });
    }
    const totalUsers = await User.count({ where: { role: 'customer' } });

    return res.status(200).json({
      status: {
        database, smtp, ai_service,
        server: {
          uptime, uptime_seconds: secs,
          memory: `${memUsed}MB / ${memTotal}MB`,
          platform: os.platform(),
          node_version: process.version,
        },
      },
      stats: { active_users_today: activeUsers, total_users: totalUsers },
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const getSystemLogs = async (req, res) => {
  try {
    const { level } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const where = {};
    if (level) where.level = level;

    const { count, rows } = await SystemLog.findAndCountAll({
      where,
      order: [['createdAt', 'DESC']],
      limit,
      offset: (page - 1) * limit,
    });
    return res.status(200).json({ total: count, totalPages: Math.ceil(count / limit), logs: rows });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// ===== KONFIGURASI =====
const getConfigs = async (req, res) => {
  try {
    const configs = {};
    for (const key of CONFIG_KEYS) {
      const value = await getConfig(key, process.env[key] || '');
      configs[key] = isSecret(key) ? (value ? MASK : '') : (value || '');
    }
    return res.status(200).json({ configs });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const updateConfigs = async (req, res) => {
  try {
    const { configs } = req.body;
    if (!configs || typeof configs !== 'object') {
      return res.status(400).json({ message: 'Data konfigurasi tidak valid' });
    }
    for (const [key, value] of Object.entries(configs)) {
      if (!CONFIG_KEYS.includes(key)) continue;
      if (typeof value !== 'string') continue;
      if (value === MASK) continue;
      await SystemConfig.upsert({ key, value, updated_by: req.user.user_id });
    }
    await saveLog('info', 'Konfigurasi sistem diperbarui', 'sysadmin', req.user.user_id,
      { keys: Object.keys(configs).filter((k) => CONFIG_KEYS.includes(k)) });
    return res.status(200).json({ message: 'Konfigurasi berhasil disimpan' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const testSmtp = async (req, res) => {
  try {
    const t = await buildTransporter();
    await withTimeout(t.verify(), 9000, 'SMTP');
    await saveLog('info', 'Test koneksi SMTP berhasil', 'smtp', req.user.user_id);
    return res.status(200).json({ message: 'Koneksi SMTP berhasil!', status: 'online' });
  } catch (err) {
    await saveLog('error', `Test koneksi SMTP gagal: ${err.message}`, 'smtp', req.user.user_id);
    return res.status(400).json({ message: `Koneksi SMTP gagal: ${err.message}`, status: 'offline' });
  }
};

const testAiService = async (req, res) => {
  try {
    await pingAi();
    await saveLog('info', 'Test koneksi AI Service berhasil', 'ai_service', req.user.user_id);
    return res.status(200).json({ message: 'AI Service dapat dijangkau', status: 'online' });
  } catch (err) {
    await saveLog('warning', `AI Service tidak dapat dijangkau: ${err.message}`, 'ai_service', req.user.user_id);
    return res.status(400).json({ message: 'AI Service tidak dapat dijangkau, pastikan server AI berjalan', status: 'offline' });
  }
};

// ===== MANAJEMEN USER =====
const getUsers = async (req, res) => {
  try {
    const { search, role } = req.query;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(parseInt(req.query.limit) || 10, 200);
    const where = {};
    if (role && ROLES.includes(role)) where.role = role;
    if (search) {
      where[Op.or] = [
        { full_name: { [Op.iLike]: `%${search}%` } },
        { email: { [Op.iLike]: `%${search}%` } },
      ];
    }
    const { count, rows } = await User.findAndCountAll({
      where,
      attributes: { exclude: ['password', 'google_id', 'reset_token', 'reset_token_expires'] },
      order: [['createdAt', 'DESC']],
      limit,
      offset: (page - 1) * limit,
    });
    return res.status(200).json({ total: count, users: rows });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const createUser = async (req, res) => {
  try {
    const { full_name, email, password, phone, role = 'customer' } = req.body;

    if (!full_name || !email || !password) {
      return res.status(400).json({ message: 'Nama, email, dan password wajib diisi' });
    }
    if (password.length < 8) {
      return res.status(400).json({ message: 'Password minimal 8 karakter' });
    }
    if (!ROLES.includes(role)) {
      return res.status(400).json({ message: 'Role tidak valid' });
    }
    if (await User.findOne({ where: { email } })) {
      return res.status(400).json({ message: 'Email sudah terdaftar' });
    }

    const user = await User.create({
      full_name, email,
      password: await bcrypt.hash(password, 10),
      phone: phone || null,
      role,
    });

    await saveLog('info', `Akun baru dibuat: ${email} (${role})`, 'user_management', req.user.user_id);
    return res.status(201).json({ message: 'Akun berhasil dibuat', user: safeUser(user) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

// Hanya data profil. Role dan password punya endpoint sendiri (butuh re-autentikasi)
const updateUser = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User tidak ditemukan' });

    const { full_name, email, phone } = req.body;

    if (email && email !== user.email) {
      if (await User.findOne({ where: { email } })) {
        return res.status(400).json({ message: 'Email sudah digunakan' });
      }
    }

    const data = {};
    if (full_name) data.full_name = full_name;
    if (email) data.email = email;
    if (phone !== undefined) data.phone = phone || null;

    await user.update(data);
    await saveLog('info', `Akun diperbarui: ${user.email}`, 'user_management', req.user.user_id);
    return res.status(200).json({ message: 'Akun berhasil diperbarui', user: safeUser(user) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const resetUserPassword = async (req, res) => {
  try {
    const { new_password } = req.body;
    if (!new_password || new_password.length < 8) {
      return res.status(400).json({ message: 'Password baru minimal 8 karakter' });
    }
    if (!(await requireReauth(req, res))) return;

    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User tidak ditemukan' });

    await user.update({ password: await bcrypt.hash(new_password, 10) });
    await saveLog('warning', `Password user direset: ${user.email}`, 'user_management', req.user.user_id);
    return res.status(200).json({ message: `Password ${user.full_name} berhasil direset` });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const toggleUserStatus = async (req, res) => {
  try {
    if (isSelf(req)) {
      return res.status(400).json({ message: 'Tidak dapat menonaktifkan akun sendiri' });
    }
    if (!(await requireReauth(req, res))) return;

    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User tidak ditemukan' });

    await user.update({ is_active: !user.is_active });
    await saveLog('warning',
      `Akun ${user.is_active ? 'diaktifkan' : 'dinonaktifkan'}: ${user.email}`,
      'user_management', req.user.user_id);

    return res.status(200).json({
      message: `User berhasil ${user.is_active ? 'diaktifkan' : 'dinonaktifkan'}`,
      user: safeUser(user),
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

const setUserRole = async (req, res) => {
  try {
    const { role } = req.body;
    if (!ROLES.includes(role)) {
      return res.status(400).json({ message: 'Role tidak valid' });
    }
    if (isSelf(req)) {
      return res.status(400).json({ message: 'Tidak dapat mengubah role akun sendiri' });
    }
    if (!(await requireReauth(req, res))) return;

    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ message: 'User tidak ditemukan' });

    const oldRole = user.role;
    await user.update({ role });
    await saveLog('warning', `Role user diubah: ${user.email} (${oldRole} → ${role})`,
      'user_management', req.user.user_id);

    return res.status(200).json({ message: `Role ${user.full_name} diubah menjadi ${role}`, user: safeUser(user) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ message: 'Server error' });
  }
};

module.exports = {
  getSystemStatus, getSystemLogs,
  getConfigs, updateConfigs, testSmtp, testAiService,
  getUsers, createUser, updateUser, resetUserPassword,
  toggleUserStatus, setUserRole,
  saveLog,
};