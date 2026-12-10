const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const PendingRegistration = require('../models/PendingRegistration');
const BadgeService = require('../services/badgeService');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const { sendEmail, getEmailTemplate } = require('../services/emailService');
const auth = require('../middleware/auth');
const { recordAuthEvent } = require('../services/authLogService');
const LoginHistoryService = require('../services/loginHistoryService');

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Limit each IP to 5 requests per `window`
  message: { error: 'Too many requests from this IP, please try again after 15 minutes' }
});

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not set in environment variables');
  process.exit(1);
}
const ACTUAL_SECRET = JWT_SECRET;

const hashToken = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

const timingSafeEqualHex = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
};

// Register
router.post('/register', authLimiter, async (req, res) => {
  try {
    console.log('[Register] Request received:', { 
      username: req.body.username, 
      email: req.body.email,
      hasPassword: !!req.body.password 
    });

    const { username, password, email, globalName } = req.body;

    if (!username || !password || !email) {
      console.log('[Register] Missing fields');
      return res.status(400).json({ error: 'Eksik alanlar var' });
    }

    // Enhanced input validation
    if (typeof username !== 'string' || typeof password !== 'string' || typeof email !== 'string') {
      console.log('[Register] Invalid data format');
      return res.status(400).json({ error: 'Geçersiz veri formatı' });
    }

    // Username validation
    if (username.length < 3 || username.length > 20) {
      console.log('[Register] Invalid username length');
      return res.status(400).json({ error: 'Kullanıcı adı 3-20 karakter arasında olmalıdır' });
    }
    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
      console.log('[Register] Invalid username format');
      return res.status(400).json({ error: 'Kullanıcı adı sadece harf, rakam ve alt çizgi içerebilir' });
    }

    // Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      console.log('[Register] Invalid email format');
      return res.status(400).json({ error: 'Geçerli bir e-posta adresi giriniz' });
    }

    // Password validation
    if (password.length < 6) {
      console.log('[Register] Password too short');
      return res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır' });
    }

    console.log('[Register] Validation passed, checking existing users...');

    console.log('[Register] Validation passed, checking existing users...');

    const existingUsers = await User.find({
      $or: [{ username }, { email: email.toLowerCase() }]
    });

    console.log('[Register] Found existing users:', existingUsers.length);

    if (existingUsers.some(u => u.isVerified !== false)) {
      console.log('[Register] User already exists (verified)');
      return res.status(400).json({ error: 'Kullanıcı adı veya e-posta zaten kullanımda.' });
    }

    if (existingUsers.length > 0) {
      console.log('[Register] Cleaning up', existingUsers.length, 'unverified users');
      await User.deleteMany({ _id: { $in: existingUsers.map(u => u._id) } });
      console.log('[Register] Cleanup complete');
    }

    // Aynı kullanıcı adı veya e-posta için bekleyen eski kayıtları temizle
    console.log('[Register] Cleaning up old pending registrations');
    await PendingRegistration.deleteMany({
      $or: [{ username }, { email: email.toLowerCase() }]
    });

    console.log('[Register] ========== CREATING PENDING REGISTRATION WITH EMAIL VERIFICATION ==========');
    console.log('[Register] Username:', username);
    console.log('[Register] Email:', email.toLowerCase());
    console.log('[Register] Generating 6-digit verification code...');
    
    const verificationCode = crypto.randomInt(100000, 1000000).toString();
    const hashedVerificationCode = hashToken(verificationCode);
    const passwordHash = await PendingRegistration.hashPassword(password);

    const pending = new PendingRegistration({
      username,
      passwordHash,
      email: email.toLowerCase(),
      globalName,
      verificationCode: hashedVerificationCode,
      attempts: 0,
      expiresAt: new Date(Date.now() + 15 * 60 * 1000)
    });

    await pending.save();
    console.log('[Register] Pending registration saved:', pending._id);

    console.log('[Register] Preparing verification email...');
    const htmlEmail = getEmailTemplate(
      'Game Tracker - E-posta Doğrulama',
      'Kaydını tamamlamak için aşağıdaki 6 haneli doğrulama kodunu uygulamaya gir:',
      verificationCode
    );
    
    console.log('[Register] Sending verification email to:', pending.email);
    const mailRes = await sendEmail(pending.email, 'Game Tracker - E-posta Doğrulama Kodu', htmlEmail);
    console.log('[Register] Email result:', { status: mailRes?.status, message: mailRes?.message });

    if (!mailRes?.status) {
      console.error('[Register] E-posta gönderilemedi:', mailRes?.message || 'Bilinmeyen hata');
      await PendingRegistration.deleteOne({ _id: pending._id });
      
      return res.status(500).json({ 
        error: 'Doğrulama e-postası gönderilemedi. Lütfen SMTP ayarlarınızı kontrol edin veya daha sonra tekrar deneyin.',
        detail: process.env.NODE_ENV === 'development' ? mailRes?.message : undefined
      });
    }

    console.log('[Register] ========== REGISTRATION PENDING EMAIL VERIFICATION ==========');
    res.status(201).json({
      requiresVerification: true,
      userId: pending._id,
      email: pending.email,
      message: 'Doğrulama kodu e-posta adresinize gönderildi. Lütfen e-postanızı kontrol edin.'
    });
  } catch (error) {
    console.error('[Auth API Error - Register]', error);
    console.error('[Auth API Error - Stack]', error.stack);
    res.status(500).json({ 
      error: 'İşlem başarısız.', 
      message: error.message,
      stack: process.env.NODE_ENV === 'development' ? error.stack : undefined
    });
  }
});

// Verify Email
router.post('/verify-email', authLimiter, async (req, res) => {
  try {
    const { userId, code } = req.body;
    
    if (typeof userId !== 'string' || typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) {
      return res.status(400).json({ error: 'Geçersiz doğrulama parametreleri.' });
    }

    const pending = await PendingRegistration.findById(userId);
    if (!pending) {
      return res.status(404).json({ error: 'Doğrulama kaydı bulunamadı veya süresi doldu. Lütfen tekrar kayıt olun.' });
    }

    if (pending.expiresAt < new Date()) {
      await PendingRegistration.deleteOne({ _id: pending._id });
      return res.status(400).json({ error: 'Doğrulama kodunun süresi dolmuş. Lütfen tekrar kayıt olun.' });
    }

    if ((pending.attempts || 0) >= 5) {
      await PendingRegistration.deleteOne({ _id: pending._id });
      return res.status(429).json({ error: 'Çok fazla hatalı deneme. Lütfen tekrar kayıt olun.' });
    }

    const incomingHash = hashToken(code.trim());
    if (!timingSafeEqualHex(pending.verificationCode, incomingHash)) {
      pending.attempts = (pending.attempts || 0) + 1;
      await pending.save();
      return res.status(400).json({ error: 'Hatalı doğrulama kodu.' });
    }

    // Kod doğruysa kullanıcıyı şimdi gerçek User koleksiyonuna kaydet
    const conflict = await User.findOne({
      $or: [{ username: pending.username }, { email: pending.email }]
    });
    if (conflict) {
      await PendingRegistration.deleteOne({ _id: pending._id });
      return res.status(400).json({ error: 'Kullanıcı adı veya e-posta zaten kullanımda.' });
    }

    const user = new User({
      username: pending.username,
      password: pending.passwordHash,
      email: pending.email,
      globalName: pending.globalName,
      isVerified: true
    });
    // passwordHash zaten bcrypt ile hashlenmiş olduğu için pre-save hook'unu atlayarak doğrudan ekle
    await User.collection.insertOne({
      ...user.toObject(),
      password: pending.passwordHash,
      createdAt: new Date()
    });
    const createdUser = await User.findOne({ email: pending.email });

    await PendingRegistration.deleteOne({ _id: pending._id });

    await LoginHistoryService.createLoginRecord(
      createdUser._id,
      createdUser.username,
      createdUser.email,
      req,
      'register',
      true
    );

    const token = jwt.sign(
      { userId: createdUser._id, tokenVersion: createdUser.tokenVersion || 0 },
      ACTUAL_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: {
        id: createdUser._id,
        username: createdUser.username,
        email: createdUser.email,
        globalName: createdUser.globalName
      }
    });

  } catch (error) {
    console.error('[Verify API Error]', error);
    res.status(500).json({ error: 'Geçersiz doğrulama işlemi.' });
  }
});

// Login
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;

    // Enhanced input validation
    if (typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Geçersiz veri formatı' });
    }

    // Username validation
    if (username.length < 3 || username.length > 20) {
      return res.status(400).json({ error: 'Kullanıcı adı 3-20 karakter arasında olmalıdır' });
    }
    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
      return res.status(400).json({ error: 'Kullanıcı adı sadece harf, rakam ve alt çizgi içerebilir' });
    }

    // Password validation
    if (password.length < 6) {
      return res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır' });
    }

    const user = await User.findOne({ username });
    if (!user || !(await user.comparePassword(password))) {
      // Başarısız giriş kaydı
      await LoginHistoryService.createLoginRecord(
        user?._id || null,
        username,
        user?.email || 'unknown@example.com',
        req,
        'login',
        false,
        'Geçersiz kullanıcı adı veya şifre'
      );
      
      await recordAuthEvent({
        userId: user?._id || null,
        username,
        action: 'login_failed',
        req,
        success: false
      });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Email verification check
    if (user.isVerified === false) {
      console.log('[Login] User not verified:', username);
      return res.status(403).json({
        error: 'Lütfen önce e-posta adresinizi doğrulayın.',
        requiresVerification: true,
        userId: user._id
      });
    }

    console.log('[Login] User authenticated and verified:', username);

    const now = new Date();
    const lastLogin = user.stats?.lastLoginDate ? new Date(user.stats.lastLoginDate) : null;
    
    if (!user.stats) user.stats = {};
    
    if (lastLogin) {
      // Start of today and start of last login day
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const startOfLastLogin = new Date(lastLogin.getFullYear(), lastLogin.getMonth(), lastLogin.getDate());
      
      const diffTime = startOfToday - startOfLastLogin;
      const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
      
      if (diffDays === 1) {
        // Next day - increment streak
        user.stats.consecutiveLoginDays = (user.stats.consecutiveLoginDays || 0) + 1;
      } else if (diffDays > 1) {
        // More than one day - reset streak
        user.stats.consecutiveLoginDays = 1;
      }
      // If diffDays === 0 (same day), do nothing to the streak
    } else {
      user.stats.consecutiveLoginDays = 1;
    }
    
    user.stats.lastLoginDate = now;
    user.lastLogin = now;
    user.markModified('stats');
    await user.save();

    // Başarılı giriş kaydı oluştur
    await LoginHistoryService.createLoginRecord(
      user._id,
      user.username,
      user.email,
      req,
      'login',
      true
    );

    // Check badges on login (async to avoid blocking login)
    setImmediate(() => {
      BadgeService.checkBadges(user._id).catch(err => {
        console.error('Badge check error:', err);
      });
    });

    const token = jwt.sign(
      { userId: user._id, tokenVersion: user.tokenVersion || 0 },
      ACTUAL_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        globalName: user.globalName
      }
    });
  } catch (error) {
    console.error('[Auth API Error]', error);
    res.status(500).json({ 
      error: 'İşlem başarısız.', 
      message: process.env.NODE_ENV === 'development' ? error.message : undefined 
    });
  }
});

// Forgot Password
router.post('/forgot-password', authLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || typeof email !== 'string') return res.status(400).json({ error: 'Lütfen geçerli bir e-posta girin.' });

    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      // Güvenlik için e-posta bulunamasa da hata gibi göstermiyoruz.
      return res.json({ success: true, message: 'Eğer bu e-posta sistemde kayıtlıysa, şifre sıfırlama bağlantısı gönderildi.' });
    }

    const resetToken = crypto.randomBytes(32).toString('hex');
    user.resetPasswordToken = hashToken(resetToken);
    user.resetPasswordExpires = Date.now() + 3600000; // 1 saat geçerli
    await user.save();

    const isLocalDev =
      process.env.NODE_ENV !== 'production' &&
      req.headers.origin &&
      req.headers.origin.includes('localhost:5173');
    const frontendUrl = (
      process.env.FRONTEND_URL ||
      (isLocalDev ? 'http://localhost:5173' : 'https://thegametracker.vercel.app')
    ).replace(/\/+$/, '');
    const resetUrl = `${frontendUrl}/#/reset-password/${resetToken}`;
    const content = `Şifreni sıfırlamak için bir talepte bulundun. Lütfen işlemi tamamlamak için aşağıdaki bağlantıya tıkla.`;
    const htmlEmail = getEmailTemplate('Şifre Sıfırlama', content, null) + 
      `<div style="text-align: center; margin-top: 20px;">
        <a href="${resetUrl}" style="background-color: #8b5cf6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">Şifremi Sıfırla</a>
      </div>`;

    sendEmail(user.email, 'Game Tracker - Şifre Sıfırlama', htmlEmail).catch((err) => {
      console.error('Forgot PW mail async error:', err);
    });

    res.json({ success: true, message: 'Eğer bu e-posta sistemde kayıtlıysa, şifre sıfırlama bağlantısı gönderildi.' });
  } catch (error) {
    console.error('Forgot PW error', error);
    res.status(500).json({ error: 'Hata oluştu' });
  }
});

// Reset Password
router.post('/reset-password', authLimiter, async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (
      typeof token !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(token) ||
      typeof newPassword !== 'string' ||
      newPassword.length < 6
    ) {
      return res.status(400).json({ error: 'Geçersiz parametreler veya şifre çok kısa.' });
    }

    const hashedToken = hashToken(token);
    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: Date.now() }
    });

    if (!user) return res.status(400).json({ error: 'Bağlantı geçersiz veya süresi dolmuş.' });

    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    user.tokenVersion = (user.tokenVersion || 0) + 1; // Eski girişleri düşürür

    await user.save();

    res.json({ success: true, message: 'Şifreniz başarıyla değiştirildi. Yeni şifrenizle giriş yapabilirsiniz.' });
  } catch (error) {
    console.error('Reset PW error', error);
    res.status(500).json({ error: 'Şifre sıfırlanamadı.' });
  }
});

module.exports = router;
