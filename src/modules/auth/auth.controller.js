
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { Op } = require('sequelize');

const { createClient } = require('@supabase/supabase-js');
const User = require('./user.model');

// ==========================================
// SUPABASE CONFIGURATION
// ==========================================

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  }
);

// ==========================================
// HELPER FUNCTIONS
// ==========================================

const generateToken = (user) => {
  return jwt.sign(
    {
      user_id: user.user_id,
      role: user.role,
    },
    process.env.JWT_SECRET,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    }
  );
};

const formatUser = (user) => ({
  user_id: user.user_id,
  full_name: user.full_name,
  email: user.email,
  role: user.role,
  avatar: user.avatar,
  pref_gender: user.pref_gender,
  pref_aroma: user.pref_aroma,
  pref_longevity: user.pref_longevity,
});

// ==========================================
// REGISTER EMAIL & PASSWORD
// ==========================================

const register = async (req, res) => {
  try {
    const {
      full_name,
      email,
      password,
      phone,
      pref_gender,
      pref_aroma,
      pref_longevity,
    } = req.body;

    if (!full_name || !email || !password) {
      return res.status(400).json({
        message: 'Nama, email, dan password wajib diisi',
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: 'Password minimal 6 karakter',
      });
    }

    const existingUser = await User.findOne({
      where: { email },
    });

    if (existingUser) {
      return res.status(400).json({
        message: 'Email sudah terdaftar',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      full_name,
      email,
      password: hashedPassword,
      phone: phone || null,
      pref_gender: pref_gender || null,
      pref_aroma: pref_aroma || null,
      pref_longevity: pref_longevity || null,
    });

    return res.status(201).json({
      message: 'Registrasi berhasil',
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Register Error:', error);

    return res.status(500).json({
      message: 'Server error',
    });
  }
};

// ==========================================
// LOGIN EMAIL & PASSWORD
// ==========================================

const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: 'Email dan password wajib diisi',
      });
    }

    const user = await User.findOne({
      where: { email },
    });

    if (!user) {
      return res.status(401).json({
        message: 'Email atau password salah',
      });
    }

    if (!user.is_active) {
      return res.status(403).json({
        message: 'Akun kamu sedang dinonaktifkan',
      });
    }

    if (!user.password) {
      return res.status(401).json({
        message: 'Akun ini terdaftar via Google. Gunakan Login dengan Google.',
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({
        message: 'Email atau password salah',
      });
    }

    await user.update({
      last_login_at: new Date(),
    });

    const token = generateToken(user);

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    return res.status(200).json({
      message: 'Login berhasil',
      token,
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Login Error:', error);

    return res.status(500).json({
      message: 'Server error',
    });
  }
};

// ==========================================
// LOGIN / REGISTER WITH GOOGLE VIA SUPABASE
// ==========================================

const googleLogin = async (req, res) => {
  try {
    const { accessToken } = req.body;

    if (!accessToken) {
      return res.status(400).json({
        message: 'Supabase access token wajib dikirim',
      });
    }

    // 1. Verify access token with Supabase
    const {
      data: { user: supabaseUser },
      error: supabaseError,
    } = await supabase.auth.getUser(accessToken);

    if (supabaseError || !supabaseUser) {
      console.error('Supabase Verification Error:', supabaseError);

      return res.status(401).json({
        message: 'Token Google tidak valid atau sudah kadaluarsa',
      });
    }

    // 2. Get Google account information
    const email = supabaseUser.email;

    if (!email) {
      return res.status(400).json({
        message: 'Email Google tidak ditemukan',
      });
    }

    const metadata = supabaseUser.user_metadata || {};

    const fullName =
      metadata.full_name ||
      metadata.name ||
      email.split('@')[0];

    const avatar =
      metadata.avatar_url ||
      metadata.picture ||
      'default-avatar.png';

    // Google identity ID, if available
    const googleIdentity = (supabaseUser.identities || []).find(
      (identity) => identity.provider === 'google'
    );

    const googleId = googleIdentity
      ? googleIdentity.user_id
      : null;

    // 3. Find existing account in PostgreSQL
    let user = await User.findOne({
      where: { email },
    });

    // 4. Create a new local account if it does not exist
    if (!user) {
      user = await User.create({
        full_name: fullName,
        email,
        password: null,
        google_id: googleId,
        role: 'customer',
        avatar,
        is_verified: true,
        is_active: true,
      });
    } else {
      // 5. Reject inactive accounts
      if (!user.is_active) {
        return res.status(403).json({
          message: 'Akun kamu sedang dinonaktifkan',
        });
      }

      // Link Google ID if the local account has none.
      // Do not overwrite an existing password or role.
      const updates = {
        last_login_at: new Date(),
      };

      if (!user.google_id && googleId) {
        updates.google_id = googleId;
      }

      if (
        (!user.avatar || user.avatar === 'default-avatar.png') &&
        avatar !== 'default-avatar.png'
      ) {
        updates.avatar = avatar;
      }

      if (!user.is_verified) {
        updates.is_verified = true;
      }

      await user.update(updates);
    }

    // 6. Update login timestamp
    if (!user.last_login_at) {
      await user.update({
        last_login_at: new Date(),
      });
    }

    // 7. Generate Decant Temcy JWT
    const token = generateToken(user);

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    // 8. Return local user and backend JWT
    return res.status(200).json({
      message: 'Login Google berhasil',
      token,
      user: formatUser(user),
    });
  } catch (error) {
    console.error('Google Login Error:', error);

    return res.status(500).json({
      message: 'Gagal melakukan login Google',
    });
  }
};

// ==========================================
// LOGOUT
// ==========================================

const logout = (req, res) => {
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
  });

  return res.status(200).json({
    message: 'Logout berhasil',
  });
};

// ==========================================
// GET LOGGED-IN USER
// ==========================================

const getMe = async (req, res) => {
  try {
    const user = await User.findByPk(req.user.user_id, {
      attributes: {
        exclude: [
          'password',
          'reset_token',
          'reset_token_expires',
        ],
      },
    });

    if (!user) {
      return res.status(404).json({
        message: 'User tidak ditemukan',
      });
    }

    return res.status(200).json({
      user,
    });
  } catch (error) {
    console.error('Get Profile Error:', error);

    return res.status(500).json({
      message: 'Server error',
    });
  }
};

// ==========================================
// FORGOT PASSWORD
// ==========================================

const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        message: 'Email wajib diisi',
      });
    }

    const user = await User.findOne({
      where: { email },
    });

    if (!user) {
      return res.status(200).json({
        message: 'Jika email terdaftar, link reset akan dikirim',
      });
    }

    if (!user.password) {
      return res.status(400).json({
        message: 'Akun ini menggunakan Google. Silakan login dengan Google.',
      });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');

    const resetExpires = new Date(
      Date.now() + 60 * 60 * 1000
    );

    await user.update({
      reset_token: resetToken,
      reset_token_expires: resetExpires,
    });

    const resetUrl =
      `${process.env.CLIENT_URL}/reset-password?token=${resetToken}`;

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });

    await transporter.sendMail({
      from: `"Decant Temcy" <${process.env.SMTP_USER}>`,
      to: user.email,
      subject: 'Reset Password - Decant Temcy',
      html: `
        <div style="font-family: Arial; max-width: 500px; margin: 0 auto; padding: 24px;">
          <h2 style="color: #b91c1c;">Reset Password</h2>
          <p>Halo <strong>${user.full_name}</strong>,</p>
          <p>Kamu meminta reset password untuk akun Decant Temcy.</p>
          <a href="${resetUrl}" style="
            display: inline-block;
            padding: 12px 24px;
            background: #b91c1c;
            color: white;
            border-radius: 8px;
            text-decoration: none;
            font-weight: bold;
            margin: 16px 0;
          ">Reset Password</a>
          <p style="color: #666; font-size: 0.85rem;">
            Pengguna aplikasi mobile dapat menyalin kode berikut:
            <br/>
            <strong style="word-break: break-all;">${resetToken}</strong>
          </p>
          <p style="color: #666; font-size: 0.85rem;">
            Link berlaku selama <strong>1 jam</strong>.
          </p>
          <p style="color: #999; font-size: 0.75rem;">
            Decant Temcy - Marketplace Parfum Premium
          </p>
        </div>
      `,
    });

    return res.status(200).json({
      message: 'Jika email terdaftar, link reset akan dikirim',
    });
  } catch (error) {
    console.error('Forgot Password Error:', error);

    return res.status(500).json({
      message: 'Server error',
    });
  }
};

// ==========================================
// RESET PASSWORD
// ==========================================

const resetPassword = async (req, res) => {
  try {
    const { token, new_password } = req.body;

    if (!token || !new_password) {
      return res.status(400).json({
        message: 'Token dan password baru wajib diisi',
      });
    }

    if (new_password.length < 6) {
      return res.status(400).json({
        message: 'Password minimal 6 karakter',
      });
    }

    const user = await User.findOne({
      where: {
        reset_token: token,
        reset_token_expires: {
          [Op.gt]: new Date(),
        },
      },
    });

    if (!user) {
      return res.status(400).json({
        message: 'Token tidak valid atau sudah kadaluarsa',
      });
    }

    const hashedPassword = await bcrypt.hash(new_password, 10);

    await user.update({
      password: hashedPassword,
      reset_token: null,
      reset_token_expires: null,
    });

    return res.status(200).json({
      message: 'Password berhasil direset. Silakan login.',
    });
  } catch (error) {
    console.error('Reset Password Error:', error);

    return res.status(500).json({
      message: 'Server error',
    });
  }
};

// ==========================================
// EXPORT
// ==========================================

module.exports = {
  register,
  login,
  googleLogin,
  logout,
  getMe,
  forgotPassword,
  resetPassword,
};
