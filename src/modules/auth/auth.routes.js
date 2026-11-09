const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth.middleware');
const { register, login, googleLogin, logout, getMe, forgotPassword, resetPassword } = require('./auth.controller');

router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);

router.post('/register', register);
router.post('/login', login);
router.post('/google', googleLogin);
router.post('/logout', logout);
router.get('/me', authenticate, getMe);

module.exports = router;