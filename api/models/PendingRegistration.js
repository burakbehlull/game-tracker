const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const pendingRegistrationSchema = new mongoose.Schema({
  username: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true
  },
  passwordHash: {
    type: String,
    required: true
  },
  globalName: {
    type: String,
    trim: true
  },
  verificationCode: {
    type: String,
    required: true
  },
  attempts: {
    type: Number,
    default: 0
  },
  expiresAt: {
    type: Date,
    required: true,
    index: { expires: 0 }
  }
});

pendingRegistrationSchema.statics.hashPassword = async function (plain) {
  return bcrypt.hash(plain, 10);
};

module.exports = mongoose.model('PendingRegistration', pendingRegistrationSchema);
