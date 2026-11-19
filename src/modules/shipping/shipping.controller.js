const { searchDestination, getCost } = require('../../config/rajaongkir');
const SystemConfig = require('../sysadmin/system_config.model');

// Kurir default sistem
const BASE_COURIERS = [
  { code: 'jne', label: 'JNE' },
  { code: 'jnt', label: 'J&T' },
  { code: 'sicepat', label: 'SiCepat' },
];

// Ambil daftar kurir yang dinonaktifkan dari tabel SystemConfig
const getDisabledCouriers = async () => {
  const config = await SystemConfig.findByPk('DISABLED_COURIERS');
  if (!config || !config.value) return [];
  try { return JSON.parse(config.value); } catch(e) { return []; }
};

// [PELANGGAN] Hanya tampilkan kurir yang aktif
const getCouriers = async (req, res) => {
  try {
    const disabled = await getDisabledCouriers();
    const active = BASE_COURIERS.filter(c => !disabled.includes(c.code));
    return res.status(200).json({ couriers: active });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// [ADMIN] Tampilkan semua kurir beserta status aktif/nonaktif
const getAdminCouriers = async (req, res) => {
  try {
    const disabled = await getDisabledCouriers();
    const result = BASE_COURIERS.map(c => ({
      ...c,
      is_active: !disabled.includes(c.code)
    }));
    return res.status(200).json({ couriers: result });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

// [ADMIN] Matikan / Hidupkan kurir
const toggleCourier = async (req, res) => {
  try {
    const { code } = req.params;
    const target = BASE_COURIERS.find(c => c.code === code);
    if (!target) return res.status(404).json({ message: 'Kurir tidak valid' });

    let disabled = await getDisabledCouriers();
    const isCurrentlyDisabled = disabled.includes(code);

    if (isCurrentlyDisabled) {
      disabled = disabled.filter(c => c !== code); // Aktifkan (Hapus dari daftar disabled)
    } else {
      disabled.push(code); // Nonaktifkan (Masukkan ke daftar disabled)
    }

    await SystemConfig.upsert({
      key: 'DISABLED_COURIERS',
      value: JSON.stringify(disabled),
      updated_by: req.user.user_id
    });

    return res.status(200).json({
      message: `Kurir ${target.label} berhasil ${isCurrentlyDisabled ? 'diaktifkan' : 'dinonaktifkan'}`,
      is_active: isCurrentlyDisabled
    });
  } catch (err) {
    return res.status(500).json({ message: 'Server error' });
  }
};

const destinations = async (req, res) => {
  try {
    const { search } = req.query;
    const data = await searchDestination(search);
    return res.status(200).json({ destinations: data });
  } catch (err) {
    console.error('[RajaOngkir Destination Error]', err.response?.data || err.message);
    return res.status(500).json({ message: 'Gagal mencari alamat tujuan' });
  }
};

const cost = async (req, res) => {
  try {
    const { destination, weight, courier } = req.body;
    const data = await getCost(destination, weight, courier);
    return res.status(200).json({ costs: data });
  } catch (err) {
    console.error('[RajaOngkir Cost Error]', err.response?.data || err.message);
    return res.status(500).json({ message: 'Gagal menghitung ongkos kirim' });
  }
};

module.exports = {
  destinations, cost, getCouriers, getAdminCouriers, toggleCourier
};