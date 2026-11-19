
const axios = require('axios');

const BASE_URL = 'https://rajaongkir.komerce.id/api/v1';

const RAJAONGKIR_KEY = process.env.RAJAONGKIR_KEY;
const ORIGIN_ID = process.env.RAJAONGKIR_ORIGIN_ID;

const api = axios.create({
  baseURL: BASE_URL,
  headers: {
    key: RAJAONGKIR_KEY,
  },
  timeout: 30000,
});

// Cari alamat tujuan berdasarkan nama kecamatan/kota
const searchDestination = async (search) => {
  if (!RAJAONGKIR_KEY) {
    throw new Error('RAJAONGKIR_KEY belum dikonfigurasi');
  }

  if (!search || search.trim().length < 3) {
    throw new Error('Kata pencarian minimal 3 karakter');
  }

  const response = await api.get('/destination/domestic-destination', {
    params: {
      search: search.trim(),
      limit: 20,
      offset: 0,
    },
  });

  return response.data.data || [];
};

// Hitung ongkos kirim
const getCost = async (destination, weight, courier) => {
  if (!RAJAONGKIR_KEY || !ORIGIN_ID) {
    throw new Error('Konfigurasi RajaOngkir belum lengkap');
  }

  if (!destination || !courier) {
    throw new Error('Destination dan courier wajib diisi');
  }

  if (!Number.isFinite(Number(weight)) || Number(weight) <= 0) {
    throw new Error('Berat paket tidak valid');
  }

  const params = new URLSearchParams();
  params.append('origin', ORIGIN_ID);
  params.append('destination', String(destination));
  params.append('weight', String(Math.ceil(Number(weight))));
  params.append('courier', courier.toLowerCase());

  const response = await api.post(
    '/calculate/domestic-cost',
    params,
    {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }
  );

  return response.data.data || [];
};

module.exports = {
  searchDestination,
  getCost,
};
