const mongoose = require('mongoose');

const authLogSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true
    },
    username: {
      type: String,
      default: '',
      index: true
    },
    action: {
      type: String,
      enum: ['login', 'logout', 'login_failed', 'register'],
      required: true,
      index: true
    },
    ipAddress: {
      type: String,
      default: 'unknown'
    },
    userAgent: {
      type: String,
      default: ''
    },
    location: {
      type: String,
      default: null
    },
    success: {
      type: Boolean,
      default: true
    },
    meta: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  },
  {
    timestamps: { createdAt: true, updatedAt: false }
  }
);

authLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('AuthLog', authLogSchema);
