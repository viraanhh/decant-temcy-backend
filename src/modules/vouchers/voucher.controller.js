
const Voucher = require("./voucher.model");
const { Op } = require("sequelize");

// ==========================================
// GET ACTIVE VOUCHERS
// Voucher aktif, belum kedaluwarsa, kuota tersedia
// ==========================================
const getActiveVouchers = async (req, res) => {
  try {
    const vouchers = await Voucher.findAll({
      where: {
        is_active: true,
        [Op.or]: [
          { expired_at: null },
          { expired_at: { [Op.gt]: new Date() } },
        ],
      },
      attributes: [
        "voucher_id",
        "code",
        "type",
        "value",
        "min_purchase",
        "max_discount",
        "expired_at",
        "quota",
        "used_count",
      ],
      order: [["value", "DESC"]],
    });

    // Filter voucher yang kuotanya masih tersedia
    const availableVouchers = vouchers.filter(
      (v) => v.used_count < v.quota
    );

    return res.status(200).json({
      vouchers: availableVouchers,
    });
  } catch (err) {
    console.error("getActiveVouchers error:", err);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// CHECK VOUCHER
// ==========================================
const checkVoucher = async (req, res) => {
  try {
    const { code, total_price } = req.body;

    const voucher = await Voucher.findOne({
      where: {
        code: code.toUpperCase(),
        is_active: true,
        [Op.or]: [
          { expired_at: null },
          { expired_at: { [Op.gt]: new Date() } },
        ],
      },
    });

    if (!voucher) {
      return res.status(404).json({
        message: "Voucher tidak ditemukan atau sudah expired",
      });
    }

    if (voucher.used_count >= voucher.quota) {
      return res.status(400).json({
        message: "Kuota voucher habis",
      });
    }

    if (total_price < voucher.min_purchase) {
      return res.status(400).json({
        message: `Minimum pembelian ${new Intl.NumberFormat("id-ID", {
          style: "currency",
          currency: "IDR",
          minimumFractionDigits: 0,
        }).format(voucher.min_purchase)}`,
      });
    }

    let discount = 0;

    if (voucher.type === "percentage") {
      discount = Math.floor(
        total_price * (voucher.value / 100)
      );

      if (voucher.max_discount) {
        discount = Math.min(discount, voucher.max_discount);
      }
    } else {
      discount = voucher.value;
    }

    return res.status(200).json({
      valid: true,
      voucher: {
        code: voucher.code,
        type: voucher.type,
        value: voucher.value,
        discount,
      },
    });
  } catch (err) {
    console.error("checkVoucher error:", err);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// ADMIN: CREATE VOUCHER
// ==========================================
const createVoucher = async (req, res) => {
  try {
    const voucher = await Voucher.create({
      ...req.body,
      code: req.body.code.toUpperCase(),
    });

    return res.status(201).json({
      message: "Voucher berhasil dibuat",
      voucher,
    });
  } catch (err) {
    console.error("createVoucher error:", err);

    if (err.name === "SequelizeUniqueConstraintError") {
      return res.status(400).json({
        message: "Kode voucher sudah digunakan",
      });
    }

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// ADMIN: GET ALL VOUCHERS
// ==========================================
const getVouchers = async (req, res) => {
  try {
    const vouchers = await Voucher.findAll({
      order: [["createdAt", "DESC"]],
    });

    return res.status(200).json({
      vouchers,
    });
  } catch (err) {
    console.error("getVouchers error:", err);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// ADMIN: UPDATE VOUCHER
// ==========================================
const updateVoucher = async (req, res) => {
  try {
    const voucher = await Voucher.findByPk(req.params.id);

    if (!voucher) {
      return res.status(404).json({
        message: "Voucher tidak ditemukan",
      });
    }

    await voucher.update(req.body);

    return res.status(200).json({
      message: "Voucher diupdate",
      voucher,
    });
  } catch (err) {
    console.error("updateVoucher error:", err);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// ADMIN: DELETE VOUCHER
// ==========================================
const deleteVoucher = async (req, res) => {
  try {
    const voucher = await Voucher.findByPk(req.params.id);

    if (!voucher) {
      return res.status(404).json({
        message: "Voucher tidak ditemukan",
      });
    }

    await voucher.destroy();

    return res.status(200).json({
      message: "Voucher dihapus",
    });
  } catch (err) {
    console.error("deleteVoucher error:", err);

    return res.status(500).json({
      message: "Server error",
    });
  }
};

// ==========================================
// EXPORT
// ==========================================
module.exports = {
  getActiveVouchers,
  checkVoucher,
  createVoucher,
  getVouchers,
  updateVoucher,
  deleteVoucher,
};
