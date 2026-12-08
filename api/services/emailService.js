const nodemailer = require('nodemailer');
const dns = require('dns');

// IPv6 (ENETUNREACH) takılmasını önlemek için DNS önceliği
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

class mailSender {
	constructor() {
		this.transporter = null;
		this.isConfigured = false;
	}

	loadEnvFiles() {
		// Load .env file from api directory first, then root directory
		if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
			const path = require('path');
			const dotenv = require('dotenv');
			
			// Try api/.env first
			dotenv.config({ path: path.resolve(__dirname, '../.env') });
			
			// If still not found, try root .env
			if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
				dotenv.config({ path: path.resolve(__dirname, '../../.env') });
			}
		}
	}

	getTransporter() {
		if (this.transporter) return this.transporter;
		
		this.loadEnvFiles();

		// SMTP bilgileri kontrolü
		if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
			console.warn('[Mail Service] SMTP yapılandırması eksik:', {
				host: !!process.env.SMTP_HOST,
				user: !!process.env.SMTP_USER,
				pass: !!process.env.SMTP_PASS
			});
			this.isConfigured = false;
			return null;
		}

		this.isConfigured = true;
		
		// Şifredeki tüm boşlukları temizle
		const cleanPass = String(process.env.SMTP_PASS || '')
			.replace(/\s+/g, '')
			.replace(/\r?\n/g, '')
			.replace(/\t/g, '')
			.trim();
		
		const smtpConfig = {
			host: process.env.SMTP_HOST || 'smtp.gmail.com',
			port: parseInt(process.env.SMTP_PORT || '587'),
			secure: false, // 587 için false (STARTTLS kullanır)
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			// Render.com ve cloud platformlar için özel ayarlar
			tls: {
				rejectUnauthorized: true,
				minVersion: 'TLSv1.2'
			},
			connectionTimeout: 20000, // 20 saniye (Render için daha uzun)
			greetingTimeout: 15000,
			socketTimeout: 20000,
			pool: false, // Render.com için pool kapalı daha iyi
			maxConnections: 1,
			rateLimit: 1, // Saniyede 1 email (rate limit'e takılmamak için)
			logger: false, // Debug logging kapalı
			debug: false
		};
		
		console.log('[Mail Service] SMTP yapılandırması yüklendi:', {
			host: smtpConfig.host,
			port: smtpConfig.port,
			user: process.env.SMTP_USER,
			secure: smtpConfig.secure
		});
		
		this.transporter = nodemailer.createTransport(smtpConfig);
		
		// Bağlantıyı doğrula
		this.transporter.verify((error, success) => {
			if (error) {
				console.error('[Mail Service] SMTP bağlantı hatası:', error.message);
			} else {
				console.log('[Mail Service] SMTP bağlantısı başarılı!');
			}
		});
		
		return this.transporter;
	}

	async send(targetEmail, { text, html, title }, retries = 3) {
		const transporter = this.getTransporter();
		
		if (!transporter) {
			console.error('[Mail] SMTP yapılandırması bulunamadı');
			return { 
				status: false, 
				error: new Error('SMTP not configured'),
				message: 'E-posta servisi yapılandırılmamış' 
			};
		}

		const fromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER;
		const fromName = process.env.SMTP_FROM_NAME || 'Game Tracker';

		console.log(`[Mail] Gönderiliyor: ${targetEmail} (${retries} deneme hakkı)`);

		const mailOptions = {
			from: `"${fromName}" <${fromEmail}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};

		for (let attempt = 1; attempt <= retries; attempt++) {
			try {
				const info = await transporter.sendMail(mailOptions);
				console.log(`[Mail Başarılı] ${targetEmail} - ID: ${info.messageId}`);
				return { 
					status: true, 
					data: info,
					messageId: info.messageId
				};
			} catch (err) {
				console.error(`[Mail Hatası - Deneme ${attempt}/${retries}]:`, err.message);
				
				// Hata detayları
				if (err.code) console.error(`[Mail Error Code]: ${err.code}`);
				if (err.command) console.error(`[Mail Command]: ${err.command}`);
				
				// Son deneme de başarısız olduysa
				if (attempt === retries) {
					return { 
						status: false, 
						error: err,
						message: err.message,
						code: err.code 
					};
				}
				
				// Yeniden denemeden önce bekle (exponential backoff)
				await new Promise(resolve => setTimeout(resolve, 1000 * Math.pow(2, attempt)));
			}
		}

		return { 
			status: false, 
			error: new Error('Max retries reached'),
			message: 'E-posta gönderilemedi - maksimum deneme sayısına ulaşıldı' 
		};
	}
}

const mailService = new mailSender();

const sendEmail = async (to, subject, htmlContent, retries = 3) => {
  return await mailService.send(to, { title: subject, html: htmlContent }, retries);
};

const escapeHtml = (str) => {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const getEmailTemplate = (title, content, codeText = null) => {
  const codeBlock = codeText
    ? `<div style="background: #18181b; padding: 20px; border-radius: 8px; text-align: center; font-size: 30px; font-weight: bold; color: #a78bfa; letter-spacing: 5px;">
        ${escapeHtml(codeText)}
      </div>`
    : '';
  return `
    <div style="font-family: Arial, sans-serif; background: #09090b; color: #fff; padding: 20px; border-radius: 10px; border: 1px solid #333;">
      <h2 style="color: #8b5cf6;">${escapeHtml(title || 'Game Tracker')}</h2>
      <p>${escapeHtml(content)}</p>
      ${codeBlock}
    </div>
  `;
};

module.exports = { sendEmail, getEmailTemplate };

const escapeHtml = (str) => {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const getEmailTemplate = (title, content, codeText = null) => {
  const codeBlock = codeText
    ? `<div style="background: #18181b; padding: 20px; border-radius: 8px; text-align: center; font-size: 30px; font-weight: bold; color: #a78bfa; letter-spacing: 5px;">
        ${escapeHtml(codeText)}
      </div>`
    : '';
  return `
    <div style="font-family: Arial, sans-serif; background: #09090b; color: #fff; padding: 20px; border-radius: 10px; border: 1px solid #333;">
      <h2 style="color: #8b5cf6;">${escapeHtml(title || 'Game Tracker')}</h2>
      <p>${escapeHtml(content)}</p>
      ${codeBlock}
    </div>
  `;
};

module.exports = { sendEmail, getEmailTemplate };
