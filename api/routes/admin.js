const express = require('express');
const router = express.Router();
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const AdminLoginAttempt = require('../models/AdminLoginAttempt');
const GameSession = require('../models/GameSession');
const adminAuth = require('../middleware/adminAuth');
const ImageUploadService = require('../services/imageUploadService');
const SystemConfig = require('../models/SystemConfig');
const Game = require('../models/Game');
const LoginHistoryService = require('../services/loginHistoryService');


const JWT_SECRET = process.env.JWT_SECRET;

// CDN Status
router.get('/cdn-status', adminAuth, async (req, res) => {
  try {
    const status = await ImageUploadService.getCDNsStatus();
    res.json(status);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Reset CDN
router.post('/cdn-reset', adminAuth, async (req, res) => {
  try {
    await SystemConfig.deleteOne({ key: 'full_cdns' });
    await ImageUploadService.setActiveCDNIndex(0);
    res.json({ message: 'CDN kotaları ve aktif seçim sıfırlandı.' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Generic Image Upload for Admin (Games, etc.)
router.post('/upload', adminAuth, async (req, res) => {
  try {
    const { image } = req.body;
    if (!image) {
      return res.status(400).json({ error: 'Resim verisi eksik' });
    }

    console.log('[Admin Upload] Starting image upload...');
    const imageUrl = await ImageUploadService.uploadImage(image);
    console.log('[Admin Upload] Upload successful:', imageUrl);
    res.json({ url: imageUrl });
  } catch (error) {
    console.error('[Admin Upload Error]', error);
    res.status(500).json({ 
      error: error.message || 'Resim yüklenemedi',
      details: error.response?.data || undefined
    });
  }
});


// Admin Login with attempt tracking
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    const ipAddress = req.ip || req.connection.remoteAddress;

    // Input validation
    if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'Geçersiz giriş bilgileri' });
    }

    // Check failed attempts in last 10 minutes
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const failedAttempts = await AdminLoginAttempt.countDocuments({
      username,
      success: false,
      attemptTime: { $gte: tenMinutesAgo }
    });

    if (failedAttempts >= 5) {
      // Log this attempt as failed
      await AdminLoginAttempt.create({
        username,
        ipAddress,
        success: false
      });
      
      return res.status(429).json({ 
        error: 'Çok fazla başarısız giriş denemesi. Hesap 10 dakika kilitlendi.',
        lockedUntil: new Date(Date.now() + 10 * 60 * 1000)
      });
    }

    // Find user and verify credentials
    const user = await User.findOne({ username });
    
    if (!user || !(await user.comparePassword(password))) {
      // Log failed attempt
      await AdminLoginAttempt.create({
        username,
        ipAddress,
        success: false
      });
      
      const remainingAttempts = 5 - (failedAttempts + 1);
      return res.status(401).json({ 
        error: 'Kullanıcı adı veya şifre hatalı',
        remainingAttempts: remainingAttempts > 0 ? remainingAttempts : 0
      });
    }

    // Migration logic: Ensure 'role' is an array and contains at least 'user'
    let userRole = Array.isArray(user.role) ? user.role : (user.role ? [user.role] : ['user']);
    
    // Also handle potential legacy 'rol' or 'roles' fields if they exist in DB
    if (user.roles && Array.isArray(user.roles)) {
      user.roles.forEach(r => { if (!userRole.includes(r)) userRole.push(r); });
    }
    if (user.rol && Array.isArray(user.rol)) {
      user.rol.forEach(r => { if (!userRole.includes(r)) userRole.push(r); });
    }

    // Check if user has admin role
    if (!userRole.includes('admin')) {
      await AdminLoginAttempt.create({
        username,
        ipAddress,
        success: false
      });
      
      return res.status(403).json({ error: 'Bu hesap admin yetkisine sahip değil' });
    }

    // Update user to have the correct role array if needed
    user.role = userRole;
    await user.save();

    // Successful login - log it
    await AdminLoginAttempt.create({
      username,
      ipAddress,
      success: true
    });

    // Clear old failed attempts for this user
    await AdminLoginAttempt.deleteMany({
      username,
      success: false,
      attemptTime: { $lt: tenMinutesAgo }
    });

    // Generate token
    const token = jwt.sign(
      { userId: user._id, tokenVersion: user.tokenVersion || 0, role: user.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: {
        id: user._id,
        username: user.username,
        email: user.email,
        role: user.role
      }
    });
  } catch (error) {
    console.error('[Admin Login Error]', error);
    res.status(500).json({ error: 'Giriş işlemi başarısız' });
  }
});

// Get dashboard statistics
router.get('/stats', adminAuth, async (req, res) => {
  try {
    const [
      totalUsers,
      totalAdmins,
      totalSessions,
      recentUsers,
      topGames
    ] = await Promise.all([
      User.countDocuments({ role: 'user' }),
      User.countDocuments({ role: 'admin' }),
      GameSession.countDocuments(),
      User.find()
        .select('username email createdAt lastLogin level xp')
        .sort({ createdAt: -1 })
        .limit(10),
      GameSession.aggregate([
        {
          $group: {
            _id: '$gameName',
            totalSessions: { $sum: 1 },
            totalMinutes: { $sum: '$durationMinutes' }
          }
        },
        { $sort: { totalSessions: -1 } },
        { $limit: 10 }
      ])
    ]);

    res.json({
      totalUsers,
      totalAdmins,
      totalSessions,
      recentUsers,
      topGames
    });
  } catch (error) {
    console.error('[Admin Stats Error]', error);
    res.status(500).json({ error: 'İstatistikler yüklenemedi' });
  }
});

// Get all users with pagination
router.get('/users', adminAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;
    const search = req.query.search || '';
    const skip = (page - 1) * limit;

    const query = search 
      ? { 
          $or: [
            { username: { $regex: search, $options: 'i' } },
            { email: { $regex: search, $options: 'i' } }
          ]
        }
      : {};

    const [users, total] = await Promise.all([
      User.find(query)
        .select('username email role createdAt lastLogin level xp isVerified')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      User.countDocuments(query)
    ]);

    res.json({
      users,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('[Admin Users Error]', error);
    res.status(500).json({ error: 'Kullanıcılar yüklenemedi' });
  }
});

// Get user details
router.get('/users/:userId', adminAuth, async (req, res) => {
  try {
    const user = await User.findById(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    const sessions = await GameSession.find({ userId: user._id })
      .sort({ startTime: -1 })
      .limit(50);

    res.json({ user, sessions });
  } catch (error) {
    console.error('[Admin User Detail Error]', error);
    res.status(500).json({ error: 'Kullanıcı detayları yüklenemedi' });
  }
});

// Update user role
router.put('/users/:userId/role', adminAuth, async (req, res) => {
  try {
    const { role } = req.body; // Expect an array of roles
    
    if (!Array.isArray(role) || role.some(r => !['user', 'admin', 'moderator'].includes(r))) {
      return res.status(400).json({ error: 'Geçersiz roller' });
    }

    const user = await User.findByIdAndUpdate(
      req.params.userId,
      { role },
      { new: true }
    ).select('username email role');

    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    res.json({ user, message: 'Kullanıcı rolleri güncellendi' });
  } catch (error) {
    console.error('[Admin Update Role Error]', error);
    res.status(500).json({ error: 'Roller güncellenemedi' });
  }
});

// Update user details (admin)
router.put('/users/:userId', adminAuth, async (req, res) => {
  try {
    const { username, email, level, xp, role, isVerified } = req.body;
    
    const updateData = {};
    if (username !== undefined) updateData.username = username;
    if (email !== undefined) updateData.email = email;
    if (level !== undefined) updateData.level = Number(level);
    if (xp !== undefined) updateData.xp = Number(xp);
    if (role !== undefined && Array.isArray(role)) updateData.role = role;
    if (isVerified !== undefined) updateData.isVerified = isVerified;

    const user = await User.findByIdAndUpdate(
      req.params.userId,
      { $set: updateData },
      { new: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    res.json({ user, message: 'Kullanıcı başarıyla güncellendi' });
  } catch (error) {
    console.error('[Admin Update User Error]', error);
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Kullanıcı adı veya e-posta zaten kullanımda' });
    }
    res.status(500).json({ error: 'Kullanıcı güncellenemedi' });
  }
});

// Delete user
router.delete('/users/:userId', adminAuth, async (req, res) => {
  try {
    // Prevent self-deletion
    if (req.params.userId === req.userId) {
      return res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz' });
    }

    const user = await User.findByIdAndDelete(req.params.userId);
    if (!user) {
      return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
    }

    // Delete user's game sessions
    await GameSession.deleteMany({ userId: user._id });

    res.json({ message: 'Kullanıcı başarıyla silindi' });
  } catch (error) {
    console.error('[Admin Delete User Error]', error);
    res.status(500).json({ error: 'Kullanıcı silinemedi' });
  }
});

// Get all game sessions with pagination
router.get('/sessions', adminAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;

    const [sessions, total] = await Promise.all([
      GameSession.find()
        .populate('userId', 'username email')
        .sort({ startTime: -1 })
        .skip(skip)
        .limit(limit),
      GameSession.countDocuments()
    ]);

    res.json({
      sessions,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('[Admin Sessions Error]', error);
    res.status(500).json({ error: 'Oturumlar yüklenemedi' });
  }
});

// --- GAME MANAGEMENT ---

// Get all games for admin (without pagination for now, or simple pagination)
router.get('/games', adminAuth, async (req, res) => {
  try {
    const games = await Game.find().sort({ name: 1 });
    res.json(games);
  } catch (error) {
    console.error('[Admin Games Error]', error);
    res.status(500).json({ error: 'Oyunlar yüklenemedi' });
  }
});

// Create new game (single or bulk)
router.post('/games', adminAuth, async (req, res) => {
  try {
    const { games } = req.body;

    // Bulk addition support
    if (games && Array.isArray(games)) {
      if (games.length === 0) return res.status(400).json({ error: 'Eklenecek oyun bulunamadı' });
      
      const results = {
        success: [],
        errors: []
      };

      for (const gameData of games) {
        try {
          if (!gameData.name || !gameData.processName) {
            results.errors.push({ name: gameData.name || 'Bilinmeyen', error: 'Ad ve exe adı gerekli' });
            continue;
          }
          const newGame = new Game(gameData);
          await newGame.save();
          results.success.push(newGame);
        } catch (err) {
          results.errors.push({ name: gameData.name, error: err.code === 11000 ? 'Bu oyun zaten var' : err.message });
        }
      }
      return res.status(207).json(results);
    }

    // Single addition support (Legacy)
    const { name, processName, genre, bannerImage } = req.body;
    if (!name || !processName) {
      return res.status(400).json({ error: 'Oyun adı ve izlenecek exe adı gereklidir' });
    }

    const game = new Game({ name, processName, genre, bannerImage });
    await game.save();
    res.status(201).json(game);
  } catch (error) {
    console.error('[Admin Create Game Error]', error);
    res.status(500).json({ error: 'Oyun eklenemedi' });
  }
});

// Update game
router.put('/games/:id', adminAuth, async (req, res) => {
  try {
    const { name, processName, genre, bannerImage } = req.body;
    
    const game = await Game.findByIdAndUpdate(
      req.params.id,
      { name, processName, genre, bannerImage, updatedAt: Date.now() },
      { new: true }
    );

    if (!game) {
      return res.status(404).json({ error: 'Oyun bulunamadı' });
    }

    res.json(game);
  } catch (error) {
    console.error('[Admin Update Game Error]', error);
    res.status(500).json({ error: 'Oyun güncellenemedi' });
  }
});

// Delete game
router.delete('/games/:id', adminAuth, async (req, res) => {
  try {
    const game = await Game.findByIdAndDelete(req.params.id);
    if (!game) {
      return res.status(404).json({ error: 'Oyun bulunamadı' });
    }
    res.json({ message: 'Oyun başarıyla silindi' });
  } catch (error) {
    console.error('[Admin Delete Game Error]', error);
    res.status(500).json({ error: 'Oyun silinemedi' });
  }
});

// --- LOGIN HISTORY MANAGEMENT ---

// Get login history with filters and pagination
router.get('/login-history', adminAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    
    const filters = {};
    if (req.query.userId) filters.userId = req.query.userId;
    if (req.query.success !== undefined) filters.success = req.query.success === 'true';
    if (req.query.loginType) filters.loginType = req.query.loginType;
    if (req.query.startDate) filters.startDate = req.query.startDate;
    if (req.query.endDate) filters.endDate = req.query.endDate;

    const result = await LoginHistoryService.getAllLoginHistory(filters, page, limit);
    res.json(result);
  } catch (error) {
    console.error('[Admin Login History Error]', error);
    res.status(500).json({ error: 'Giriş geçmişi yüklenemedi' });
  }
});

// Get login statistics
router.get('/login-stats', adminAuth, async (req, res) => {
  try {
    const stats = await LoginHistoryService.getLoginStats();
    res.json(stats);
  } catch (error) {
    console.error('[Admin Login Stats Error]', error);
    res.status(500).json({ error: 'Giriş istatistikleri yüklenemedi' });
  }
});

// Get user's login history
router.get('/users/:userId/login-history', adminAuth, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 20;
    const history = await LoginHistoryService.getUserLoginHistory(req.params.userId, limit);
    res.json(history);
  } catch (error) {
    console.error('[Admin User Login History Error]', error);
    res.status(500).json({ error: 'Kullanıcı giriş geçmişi yüklenemedi' });
  }
});

module.exports = router;

