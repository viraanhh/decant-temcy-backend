const axios = require('axios');

const AI_ENDPOINT =
  process.env.AI_ENDPOINT_URL || 'http://10.131.229.105:8000/api/chat';

const AI_API_KEY = process.env.AI_API_KEY;

const chat = async (req, res) => {
  try {
    const { message, session_id } = req.body;

    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({
        message: 'Message wajib diisi',
      });
    }

    if (message.trim().length > 500) {
      return res.status(400).json({
        message: 'Pesan maksimal 500 karakter',
      });
    }

    if (!session_id || typeof session_id !== 'string') {
      return res.status(400).json({
        message: 'Session ID wajib diisi',
      });
    }

    if (!AI_API_KEY) {
      console.error('[Chatbot] AI_API_KEY belum dikonfigurasi');

      return res.status(500).json({
        message: 'Konfigurasi chatbot belum lengkap',
      });
    }

    const aiResponse = await axios.post(
      AI_ENDPOINT,
      {
        session_id,
        message: message.trim(),
      },
      {
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': AI_API_KEY,
        },
        timeout: 90000,
      }
    );

    return res.status(200).json({
      reply: aiResponse.data?.reply || 'Maaf, belum ada jawaban dari Mincy.',
      recommendations: aiResponse.data?.recommendations ?? null,
    });

  } catch (err) {
    console.error(
      '[Chatbot] Error:',
      err.response?.data || err.message
    );

    if (err.response?.status === 401) {
      return res.status(502).json({
        message: 'Autentikasi ke layanan chatbot gagal. Periksa API key.',
      });
    }

    if (err.response?.status === 422) {
      return res.status(502).json({
        message: 'Format request ke layanan chatbot tidak sesuai.',
      });
    }

    if (err.code === 'ECONNABORTED') {
      return res.status(504).json({
        message: 'Chatbot membutuhkan waktu terlalu lama untuk merespons.',
      });
    }

    if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') {
      return res.status(503).json({
        message: 'Layanan chatbot sedang tidak dapat dihubungi.',
      });
    }

    return res.status(502).json({
      message: 'Terjadi kesalahan saat menghubungi layanan chatbot.',
    });
  }
};

// Reset percakapan dilakukan dari sisi mobile dengan session_id baru.
// API temanmu tidak menyediakan endpoint reset.
const resetSession = async (req, res) => {
  return res.status(200).json({
    message: 'Session baru dapat dimulai.',
  });
};

module.exports = { chat, resetSession };