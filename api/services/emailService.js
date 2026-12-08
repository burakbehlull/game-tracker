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

	getTransporter() {
		if (this.transporter) return this.transporter;
		if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
			const path = require('path');
			const dotenv = require('dotenv');
			dotenv.config({ path: path.resolve(__dirname, '../../.env.local') });
			dotenv.config({ path: path.resolve(__dirname, '../../.env') });
		}
		const cleanPass = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, '') : '';
		this.transporter = nodemailer.createTransport({
			host: 'smtp.gmail.com',
			port: 465, // Port 465 genellikle bulutlarda daha kararlıdır
			secure: true,
			family: 4, // Kesinlikle IPv4 zorlaması
			connectionTimeout: 10000,
			greetingTimeout: 10000,
			socketTimeout: 15000,
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			tls: {
				rejectUnauthorized: true,
				servername: 'smtp.gmail.com'
			}
		});
		return this.transporter;
	}

	async send(targetEmail, { text, html, title }) {
		console.log(`[Mail] Gönderiliyor: ${targetEmail}`);
		
		const mailOptions = {
			from: `"Game Tracker" <${process.env.SMTP_USER}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};
		
		return new Promise((resolve) => {
			this.getTransporter().sendMail(mailOptions, (err, data) => {
				if(err) {
					console.error("[Mail Hatası]: ", err.message);
					resolve({ status: false, error: err });
				} else {
					console.log("[Mail Başarılı]");
					resolve({ status: true, data: data });
				}
			});
		});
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
