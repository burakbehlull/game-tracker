const LoginHistory = require('../models/LoginHistory');
const axios = require('axios');

class LoginHistoryService {
  /**
   * IP adresinden konum bilgisi al
   */
  async getLocationFromIP(ipAddress) {
    // Localhost kontrolü
    if (ipAddress === '::1' || ipAddress === '127.0.0.1' || ipAddress === 'localhost') {
      return {
        country: 'Türkiye',
        region: 'İstanbul',
        city: 'İstanbul',
        timezone: 'Europe/Istanbul',
        isp: 'Localhost'
      };
    }

    try {
      // ip-api.com (ücretsiz, 45 req/min limit)
      const response = await axios.get(`http://ip-api.com/json/${ipAddress}?fields=status,country,regionName,city,timezone,isp`, {
        timeout: 3000
      });

      if (response.data.status === 'success') {
        return {
          country: response.data.country || 'Bilinmiyor',
          region: response.data.regionName || 'Bilinmiyor',
          city: response.data.city || 'Bilinmiyor',
          timezone: response.data.timezone || 'Bilinmiyor',
          isp: response.data.isp || 'Bilinmiyor'
        };
      }
    } catch (error) {
      console.error('[LoginHistory] Konum bilgisi alınamadı:', error.message);
    }

    // Fallback
    return {
      country: 'Bilinmiyor',
      region: 'Bilinmiyor',
      city: 'Bilinmiyor',
      timezone: 'Bilinmiyor',
      isp: 'Bilinmiyor'
    };
  }

  /**
   * User-Agent'tan cihaz bilgisi parse et
   */
  parseUserAgent(userAgent) {
    if (!userAgent) {
      return {
        browser: 'Bilinmiyor',
        os: 'Bilinmiyor',
        device: 'Bilinmiyor',
        userAgent: ''
      };
    }

    const ua = userAgent.toLowerCase();
    let browser = 'Diğer';
    let os = 'Bilinmiyor';
    let device = 'Desktop';

    // Browser Detection
    if (ua.includes('edg')) browser = 'Edge';
    else if (ua.includes('chrome')) browser = 'Chrome';
    else if (ua.includes('firefox')) browser = 'Firefox';
    else if (ua.includes('safari') && !ua.includes('chrome')) browser = 'Safari';
    else if (ua.includes('opera') || ua.includes('opr')) browser = 'Opera';

    // OS Detection
    if (ua.includes('windows')) os = 'Windows';
    else if (ua.includes('mac')) os = 'macOS';
    else if (ua.includes('linux')) os = 'Linux';
    else if (ua.includes('android')) os = 'Android';
    else if (ua.includes('ios') || ua.includes('iphone') || ua.includes('ipad')) os = 'iOS';

    // Device Detection
    if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone')) device = 'Mobile';
    else if (ua.includes('tablet') || ua.includes('ipad')) device = 'Tablet';

    return {
      browser,
      os,
      device,
      userAgent
    };
  }

  /**
   * Request'ten IP adresini al
   */
  getIPAddress(req) {
    return (
      req.headers['x-forwarded-for']?.split(',')[0].trim() ||
      req.headers['x-real-ip'] ||
      req.connection?.remoteAddress ||
      req.socket?.remoteAddress ||
      '127.0.0.1'
    );
  }

  /**
   * Giriş kaydı oluştur
   */
  async createLoginRecord(userId, username, email, req, loginType = 'login', success = true, errorMessage = null) {
    try {
      const ipAddress = this.getIPAddress(req);
      const userAgent = req.headers['user-agent'] || '';

      // Konum bilgisini al (async ama beklemiyoruz, default değerler kullanılacak)
      let location = {
        country: 'Bilinmiyor',
        region: 'Bilinmiyor',
        city: 'Bilinmiyor',
        timezone: 'Bilinmiyor',
        isp: 'Bilinmiyor'
      };

      // Konum bilgisini arka planda al
      this.getLocationFromIP(ipAddress).then(loc => {
        location = loc;
      });

      const device = this.parseUserAgent(userAgent);

      // 100ms bekle ki location bilgisi gelsin
      await new Promise(resolve => setTimeout(resolve, 100));

      const record = await LoginHistory.create({
        userId,
        username,
        email,
        loginType,
        success,
        ipAddress,
        location,
        device,
        errorMessage
      });

      console.log(`[LoginHistory] ${loginType} kaydı oluşturuldu: ${username} (${ipAddress})`);
      return record;
    } catch (error) {
      console.error('[LoginHistory] Kayıt oluşturulamadı:', error);
      return null;
    }
  }

  /**
   * Kullanıcının son girişlerini getir
   */
  async getUserLoginHistory(userId, limit = 10) {
    try {
      return await LoginHistory.find({ userId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean();
    } catch (error) {
      console.error('[LoginHistory] Kullanıcı geçmişi alınamadı:', error);
      return [];
    }
  }

  /**
   * Admin için tüm giriş kayıtlarını getir
   */
  async getAllLoginHistory(filters = {}, page = 1, limit = 50) {
    try {
      const query = {};

      // Filters
      if (filters.userId) query.userId = filters.userId;
      if (filters.success !== undefined) query.success = filters.success;
      if (filters.loginType) query.loginType = filters.loginType;
      if (filters.startDate || filters.endDate) {
        query.createdAt = {};
        if (filters.startDate) query.createdAt.$gte = new Date(filters.startDate);
        if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate);
      }

      const skip = (page - 1) * limit;
      
      const [records, total] = await Promise.all([
        LoginHistory.find(query)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        LoginHistory.countDocuments(query)
      ]);

      return {
        records,
        pagination: {
          total,
          page,
          limit,
          pages: Math.ceil(total / limit)
        }
      };
    } catch (error) {
      console.error('[LoginHistory] Tüm geçmiş alınamadı:', error);
      return { records: [], pagination: { total: 0, page: 1, limit, pages: 0 } };
    }
  }

  /**
   * İstatistikler
   */
  async getLoginStats() {
    try {
      const [totalLogins, successfulLogins, failedLogins, uniqueUsers, recentLogins] = await Promise.all([
        LoginHistory.countDocuments({ loginType: 'login' }),
        LoginHistory.countDocuments({ loginType: 'login', success: true }),
        LoginHistory.countDocuments({ loginType: 'login', success: false }),
        LoginHistory.distinct('userId'),
        LoginHistory.find({ loginType: 'login' }).sort({ createdAt: -1 }).limit(5).lean()
      ]);

      return {
        totalLogins,
        successfulLogins,
        failedLogins,
        uniqueUsers: uniqueUsers.length,
        recentLogins
      };
    } catch (error) {
      console.error('[LoginHistory] İstatistikler alınamadı:', error);
      return {
        totalLogins: 0,
        successfulLogins: 0,
        failedLogins: 0,
        uniqueUsers: 0,
        recentLogins: []
      };
    }
  }
}

module.exports = new LoginHistoryService();
