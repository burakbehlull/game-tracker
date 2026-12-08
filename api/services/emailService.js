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

	getTransporter() {
		if (this.transporter) return this.transporter;
		
		// Çoklu .env dosyası desteği
		if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
			const path = require('path');
			const dotenv = require('dotenv');
			
			// api/.env'yi önce dene
			dotenv.config({ path: path.resolve(__dirname, '../.env') });
			
			// Hala yoksa root .env dosyalarını dene
			if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
				dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
			}
			if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
				dotenv.config({ path: path.resolve(__dirname, '../../.env') });
			}
		}

		// SMTP bilgileri yoksa hata vermeden null dön
		if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
			console.warn('[Mail Service] SMTP_USER veya SMTP_PASS tanımlanmamış. E-posta servisi devre dışı.');
			this.isConfigured = false;
			return null;
		}

		this.isConfigured = true;
		
		// Şifredeki TÜM boşlukları (space, tab, newline vs.) kaldır
		// Gmail App Password formatı: "xxxx xxxx xxxx xxxx" -> "xxxxxxxxxxxxxxxx"
		let rawPass = process.env.SMTP_PASS || '';
		const cleanPass = String(rawPass)
			.replace(/\s+/g, '')  // Tüm whitespace karakterlerini kaldır
			.replace(/\r?\n/g, '') // Newline karakterlerini kaldır
			.replace(/\t/g, '')    // Tab karakterlerini kaldır
			.trim();               // Baştaki ve sondaki boşlukları kaldır
		
		if (cleanPass.length < 10) {
			console.warn('[Mail Service] SMTP_PASS çok kısa görünüyor, lütfen kontrol edin');
		}
		
		console.log('[Mail Service] SMTP yapılandırması yüklendi:', {
			user: process.env.SMTP_USER,
			rawPassLength: rawPass.length,
			cleanPassLength: cleanPass.length,
			removedChars: rawPass.length - cleanPass.length
		});
		
		this.transporter = nodemailer.createTransport({
			host: 'smtp.gmail.com',
			port: 587, // 465 yerine 587 kullan (STARTTLS)
			secure: false, // false olmalı 587 için
			family: 4, // IPv4'ü zorla
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			tls: {
				rejectUnauthorized: true,
				servername: 'smtp.gmail.com',
				ciphers: 'SSLv3'
			},
			connectionTimeout: 10000, // 10 saniye timeout
			greetingTimeout: 5000, // 5 saniye greeting timeout
			socketTimeout: 10000, // Socket timeout
			dnsTimeout: 5000, // DNS timeout
			// IPv6'yı tamamen devre dışı bırak
			localAddress: undefined,
		});
		
		return this.transporter;
	}

	async send(targetEmail, { text, html, title }, retries = 3) {
		const transporter = this.getTransporter();
		
		// SMTP ayarları yoksa başarısız dön
		if (!transporter) {
			console.error('[Mail] SMTP yapılandırması bulunamadı');
			return { 
				status: false, 
				error: new Error('SMTP not configured'),
				message: 'E-posta servisi yapılandırılmamış' 
			};
		}

		console.log(`[Mail] Gönderiliyor: ${targetEmail} (${retries} deneme hakkı)`);

		const mailOptions = {
			from: `"Game Tracker" <${process.env.SMTP_USER}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};

		for (let attempt = 1; attempt <= retries; attempt++) {
			try {
				const info = await transporter.sendMail(mailOptions);
				console.log(`[Mail Başarılı] ${targetEmail} - ID: ${info.messageId}`);
				return { status: true, data: info };
			} catch (err) {
				console.error(`[Mail Hatası - Deneme ${attempt}/${retries}]:`, err.message);
				
				// Son deneme de başarısız olduysa
				if (attempt === retries) {
					return { 
						status: false, 
						error: err,
						message: err.message 
					};
				}
				
				// Yeniden denemeden önce kısa bekle
				await new Promise(resolve => setTimeout(resolve, 2000 * attempt));
			}
		}

		return { 
			status: false, 
			error: new Error('Max retries reached'),
			message: 'E-posta gönderilemedi' 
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
