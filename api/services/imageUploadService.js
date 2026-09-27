const axios = require('axios');
const SystemConfig = require('../models/SystemConfig');

function stripBase64Prefix(base64Data) {
  return String(base64Data || '').replace(/^data:image\/\w+;base64,/, '');
}

function parseCloudinaryConfig() {
  const url = process.env.CLOUDINARY_URL || '';
  if (url.startsWith('cloudinary://')) {
    try {
      const withoutScheme = url.replace('cloudinary://', '');
      const [credentials, cloudName] = withoutScheme.split('@');
      const [apiKey, apiSecret] = credentials.split(':');
      if (cloudName && apiKey && apiSecret) {
        return { cloudName, apiKey, apiSecret };
      }
    } catch {
      // ignore parse errors
    }
  }

  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
    return {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      apiKey: process.env.CLOUDINARY_API_KEY,
      apiSecret: process.env.CLOUDINARY_API_SECRET
    };
  }

  // Unsigned preset flow
  if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_UPLOAD_PRESET) {
    return {
      cloudName: process.env.CLOUDINARY_CLOUD_NAME,
      uploadPreset: process.env.CLOUDINARY_UPLOAD_PRESET
    };
  }

  return null;
}

class ImageUploadService {
  getCdns() {
    const cloudinary = parseCloudinaryConfig();
    return [
      {
        id: 'imgbb',
        name: 'ImgBB',
        uploadUrl: 'https://api.imgbb.com/1/upload',
        apiKey: process.env.IMGBB_API_KEY || null,
        configured: !!process.env.IMGBB_API_KEY,
        upload: this.uploadToImgBB.bind(this)
      },
      {
        id: 'freeimage',
        name: 'FreeImage',
        uploadUrl: 'https://freeimage.host/api/1/upload',
        apiKey: process.env.FREEIMAGE_API_KEY || null,
        configured: !!process.env.FREEIMAGE_API_KEY,
        upload: this.uploadToFreeImage.bind(this)
      },
      {
        id: 'cloudinary',
        name: 'Cloudinary',
        apiKey: cloudinary ? 'configured' : null,
        configured: !!cloudinary,
        cloudinary,
        upload: this.uploadToCloudinary.bind(this)
      }
    ];
  }

  async getActiveCDNIndex() {
    let config = await SystemConfig.findOne({ key: 'active_cdn_index' });
    if (!config) {
      config = await SystemConfig.create({
        key: 'active_cdn_index',
        value: 0,
        description: 'Current active CDN index for sequential failover'
      });
    }
    return config.value;
  }

  async setActiveCDNIndex(index) {
    await SystemConfig.updateOne(
      { key: 'active_cdn_index' },
      { $set: { value: index, updatedAt: new Date() } },
      { upsert: true }
    );
  }

  async getCDNsStatus() {
    const cdns = this.getCdns();
    const activeIndex = await this.getActiveCDNIndex();
    const fullCDNs = await SystemConfig.findOne({ key: 'full_cdns' });
    const fullCDNIds = fullCDNs ? fullCDNs.value : [];

    return cdns.map((cdn, index) => ({
      id: cdn.id,
      name: cdn.name,
      isActive: index === activeIndex,
      isFull: fullCDNIds.includes(cdn.id),
      hasKey: !!cdn.configured,
      priority: index + 1
    }));
  }

  async markCDNAsFull(cdnId) {
    let config = await SystemConfig.findOne({ key: 'full_cdns' });
    if (!config) {
      config = await SystemConfig.create({ key: 'full_cdns', value: [] });
    }

    if (!config.value.includes(cdnId)) {
      config.value.push(cdnId);
      await config.save();
    }

    const currentIndex = await this.getActiveCDNIndex();
    const cdns = this.getCdns();
    if (currentIndex < cdns.length - 1) {
      await this.setActiveCDNIndex(currentIndex + 1);
    }
  }

  async uploadImage(base64Data) {
    if (!base64Data || typeof base64Data !== 'string') {
      throw new Error('Geçersiz görsel verisi');
    }

    // ~4.5MB raw base64 ceiling (prevents CDN timeouts)
    if (base64Data.length > 6_000_000) {
      throw new Error('Görsel çok büyük. Lütfen 3MB altı bir görsel seçin.');
    }

    const fullCDNs = await SystemConfig.findOne({ key: 'full_cdns' });
    const fullCDNIds = fullCDNs ? fullCDNs.value : [];
    const cdns = this.getCdns();
    const errors = [];

    for (let i = 0; i < cdns.length; i++) {
      const cdn = cdns[i];

      if (fullCDNIds.includes(cdn.id)) {
        console.log(`[ImageUpload] Skipping ${cdn.name} because it is marked as FULL.`);
        continue;
      }

      if (!cdn.configured) {
        console.warn(`[ImageUpload] CDN ${cdn.name} is missing credentials, skipping...`);
        continue;
      }

      try {
        const url = await cdn.upload(base64Data, cdn);
        if (url) {
          console.log(`[ImageUpload] Success via ${cdn.name}: ${url}`);
          return url;
        }
        errors.push(`${cdn.name}: boş URL döndü`);
      } catch (error) {
        const detail = error.response?.data
          ? JSON.stringify(error.response.data).slice(0, 300)
          : error.message;
        console.error(`[ImageUpload] ${cdn.name} failed:`, detail);
        errors.push(`${cdn.name}: ${error.message}`);

        const errorMessage = (error.response?.data?.error?.message || error.message || '').toLowerCase();
        if (
          errorMessage.includes('quota') ||
          errorMessage.includes('limit') ||
          error.response?.status === 402 ||
          error.response?.status === 429
        ) {
          console.warn(`[ImageUpload] ${cdn.name} reached quota limit. Marking as FULL.`);
          await this.markCDNAsFull(cdn.id);
        }
      }
    }

    throw new Error(
      errors.length
        ? `Görsel yüklenemedi. ${errors.join(' | ')}`
        : 'Tüm CDN servisleri yapılandırılmamış. Render ortamına IMGBB_API_KEY / FREEIMAGE_API_KEY ekleyin.'
    );
  }

  async uploadToImgBB(base64Data, cdn) {
    const formData = new URLSearchParams();
    formData.append('image', stripBase64Prefix(base64Data));

    const response = await axios.post(`${cdn.uploadUrl}?key=${cdn.apiKey}`, formData, {
      timeout: 30000
    });

    const url = response.data?.data?.display_url || response.data?.data?.url;
    if (!url) throw new Error('ImgBB yanıtında URL yok');
    return url;
  }

  async uploadToFreeImage(base64Data, cdn) {
    const formData = new URLSearchParams();
    formData.append('source', stripBase64Prefix(base64Data));
    formData.append('action', 'upload');
    formData.append('format', 'json');

    const response = await axios.post(`${cdn.uploadUrl}?key=${cdn.apiKey}`, formData, {
      timeout: 30000,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    });

    const url =
      response.data?.image?.url ||
      response.data?.image?.display_url ||
      response.data?.image?.url_viewer ||
      response.data?.url;
    if (!url) throw new Error('FreeImage yanıtında URL yok');
    return url;
  }

  async uploadToCloudinary(base64Data, cdn) {
    const cfg = cdn.cloudinary || parseCloudinaryConfig();
    if (!cfg?.cloudName) throw new Error('Cloudinary yapılandırması eksik');

    const endpoint = `https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`;
    const formData = new URLSearchParams();
    formData.append('file', base64Data.startsWith('data:') ? base64Data : `data:image/jpeg;base64,${base64Data}`);

    if (cfg.uploadPreset) {
      formData.append('upload_preset', cfg.uploadPreset);
    } else if (cfg.apiKey && cfg.apiSecret) {
      // Signed upload without cloudinary SDK: timestamp + signature
      const crypto = require('crypto');
      const timestamp = Math.floor(Date.now() / 1000);
      const toSign = `timestamp=${timestamp}${cfg.apiSecret}`;
      const signature = crypto.createHash('sha1').update(toSign).digest('hex');
      formData.append('api_key', cfg.apiKey);
      formData.append('timestamp', String(timestamp));
      formData.append('signature', signature);
    } else {
      throw new Error('Cloudinary upload preset veya api secret gerekli');
    }

    const response = await axios.post(endpoint, formData, { timeout: 30000 });
    const url = response.data?.secure_url || response.data?.url;
    if (!url) throw new Error('Cloudinary yanıtında URL yok');
    return url;
  }
}

module.exports = new ImageUploadService();
