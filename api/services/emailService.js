const nodemailer = require('nodemailer');
const dns = require('dns');

// IPv6 (ENETUNREACH) takılmasını önlemek için DNS önceliği
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}

class mailSender {
	constructor() {
		this.transporter = null;
	}

	ensureEnv() {
		if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
			const path = require('path');
			const dotenv = require('dotenv');
			dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
			dotenv.config({ path: path.resolve(__dirname, '../../.env') });
		}
	}

	createTransporter(port, secure) {
		this.ensureEnv();
		const cleanPass = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, '') : '';
		return nodemailer.createTransport({
			host: 'smtp.gmail.com',
			port,
			secure,
			requireTLS: !secure,
			family: 4,
			connectionTimeout: 6000,
			greetingTimeout: 6000,
			socketTimeout: 10000,
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			tls: {
				rejectUnauthorized: true,
				servername: 'smtp.gmail.com'
			}
		});
	}

	async sendWithTransporter(transporter, mailOptions) {
		return new Promise((resolve) => {
			transporter.sendMail(mailOptions, (err, data) => {
				if (err) {
					resolve({ status: false, error: err });
				} else {
					resolve({ status: true, data });
				}
			});
		});
	}

	async send(targetEmail, { text, html, title }) {
		this.ensureEnv();
		console.log(`[Mail] Gönderiliyor: ${targetEmail}`);

		const mailOptions = {
			from: `"Game Tracker" <${process.env.SMTP_USER}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};

		// 1. Port 465 (SMTPS) dene
		const res465 = await this.sendWithTransporter(this.createTransporter(465, true), mailOptions);
		if (res465.status) {
			console.log('[Mail Başarılı (465)]');
			return res465;
		}
		console.error('[Mail Hatası (465)]:', res465.error?.code || '', res465.error?.message);

		// 2. Port 587 (STARTTLS) fallback
		const res587 = await this.sendWithTransporter(this.createTransporter(587, false), mailOptions);
		if (res587.status) {
			console.log('[Mail Başarılı (587)]');
			return res587;
		}
		console.error('[Mail Hatası (587)]:', res587.error?.code || '', res587.error?.message);

		return res587;
	}
}

const mailService = new mailSender();

const sendEmail = async (to, subject, htmlContent) => {
  return await mailService.send(to, { title: subject, html: htmlContent });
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
