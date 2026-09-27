const axios = require('axios');
const AuthLog = require('../models/AuthLog');

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function getUserAgent(req) {
  return req.headers['user-agent'] || '';
}

async function resolveLocation(ipAddress) {
  if (!ipAddress || ipAddress === 'unknown' || ipAddress === '::1' || ipAddress.startsWith('127.') || ipAddress.startsWith('::ffff:127.')) {
    return 'Localhost';
  }

  try {
    const cleanIp = ipAddress.replace('::ffff:', '');
    const { data } = await axios.get(`http://ip-api.com/json/${encodeURIComponent(cleanIp)}?fields=status,country,regionName,city,query`, {
      timeout: 2000
    });
    if (data?.status === 'success') {
      return [data.city, data.regionName, data.country].filter(Boolean).join(', ');
    }
  } catch {
    // ignore geo lookup failures
  }
  return null;
}

async function recordAuthEvent({
  userId = null,
  username = '',
  action,
  req,
  success = true,
  meta = {}
}) {
  try {
    const ipAddress = getClientIp(req);
    const userAgent = getUserAgent(req);
    const location = await resolveLocation(ipAddress);

    await AuthLog.create({
      userId,
      username,
      action,
      ipAddress,
      userAgent,
      location,
      success,
      meta
    });
  } catch (error) {
    console.error('[AuthLog] Failed to record event:', error.message);
  }
}

module.exports = {
  getClientIp,
  getUserAgent,
  resolveLocation,
  recordAuthEvent
};
