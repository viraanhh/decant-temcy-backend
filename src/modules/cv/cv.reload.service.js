
const axios = require('axios');

const reloadCVData = async () => {
  const baseUrl = process.env.CV_BASE_URL;
  const token = process.env.CV_RELOAD_TOKEN;

  if (!baseUrl || !token) {
    console.warn('[CV] CV_BASE_URL atau CV_RELOAD_TOKEN belum dikonfigurasi');
    return;
  }

  try {
    const response = await axios.post(
      `${baseUrl.replace(/\/+$/, '')}/reload`,
      {},
      {
        headers: {
          'X-Reload-Token': token
        },
        timeout: 15000
      }
    );

    console.log(
      `[CV] Reload berhasil: ${response.data.jumlah_produk} produk`
    );
  } catch (error) {
    console.error(
      '[CV] Gagal reload:',
      error.response?.data || error.message
    );
  }
};

module.exports = reloadCVData;
