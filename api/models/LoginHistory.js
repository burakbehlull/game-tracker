const mongoose = require('mongoose');

const loginHistorySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  username: {
    type: String,
    required: true
  },
  email: {
    type: String,
    required: true
  },
  loginType: {
    type: String,
    enum: ['login', 'logout', 'register', 'token_refresh'],
    default: 'login'
  },
  success: {
    type: Boolean,
    default: true
  },
  // IP Bilgileri
  ipAddress: {
    type: String,
    required: true
  },
  // Konum Bilgileri
  location: {
    country: { type: String, default: 'Bilinmiyor' },
    region: { type: String, default: 'Bilinmiyor' },
    city: { type: String, default: 'Bilinmiyor' },
    timezone: { type: String, default: 'Bilinmiyor' },
    isp: { type: String, default: 'Bilinmiyor' }
  },
  // Cihaz Bilgileri
  device: {
    browser: { type: String, default: 'Bilinmiyor' },
    os: { type: String, default: 'Bilinmiyor' },
    device: { type: String, default: 'Bilinmiyor' }, // Desktop, Mobile, Tablet
    userAgent: { type: String, default: '' }
  },
  // Hata Bilgisi (başarısız girişler için)
  errorMessage: {
    type: String,
    default: null
  },
  // Timestamp
  createdAt: {
    type: Date,
    default: Date.now,
    index: true
  }
});

// Index for admin queries
loginHistorySchema.index({ createdAt: -1 });
loginHistorySchema.index({ userId: 1, createdAt: -1 });
loginHistorySchema.index({ success: 1, createdAt: -1 });

module.exports = mongoose.model('LoginHistory', loginHistorySchema);
