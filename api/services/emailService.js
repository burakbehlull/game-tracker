const nodemailer = require('nodemailer');

class mailSender {
	constructor() {
		this.transporter = null;
	}

	getTransporter() {
		if (this.transporter) {
			console.log('[Mail Service] Using existing transporter (cached)');
			return this.transporter;
		}
		
		console.log('[Mail Service] Creating new transporter...');
		console.log('[Mail Service] Environment check:', {
			SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com (default)',
			SMTP_PORT: process.env.SMTP_PORT || '465 (default)',
			SMTP_USER: process.env.SMTP_USER ? 'SET' : 'MISSING',
			SMTP_PASS: process.env.SMTP_PASS ? `SET (${process.env.SMTP_PASS.length} chars)` : 'MISSING',
			NODE_ENV: process.env.NODE_ENV || 'not set'
		});
		
		if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
			console.error('[Mail Service] SMTP credentials missing!');
			return null;
		}
		
		const cleanPass = process.env.SMTP_PASS.replace(/\s+/g, '');
		const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
		const smtpPort = parseInt(process.env.SMTP_PORT || '465');
		const isSecure = smtpPort === 465;
		
		console.log('[Mail Service] SMTP_PASS cleanup:', {
			original_length: process.env.SMTP_PASS.length,
			cleaned_length: cleanPass.length,
			removed_chars: process.env.SMTP_PASS.length - cleanPass.length
		});
		
		const smtpConfig = {
			host: smtpHost,
			port: smtpPort,
			secure: isSecure,
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			tls: {
				rejectUnauthorized: true
			},
			connectionTimeout: 20000,
			greetingTimeout: 15000,
			socketTimeout: 20000,
			logger: true,
			debug: true
		};
		
		console.log('[Mail Service] Creating transporter with config:', {
			host: smtpConfig.host,
			port: smtpConfig.port,
			secure: smtpConfig.secure,
			user: smtpConfig.auth.user,
			connectionTimeout: smtpConfig.connectionTimeout
		});
		
		this.transporter = nodemailer.createTransport(smtpConfig);
		
		// Test connection
		console.log('[Mail Service] Testing SMTP connection...');
		this.transporter.verify((error, success) => {
			if (error) {
				console.error('[Mail Service] SMTP connection test FAILED:', {
					error: error.message,
					code: error.code,
					command: error.command
				});
			} else {
				console.log('[Mail Service] SMTP connection test SUCCESS!');
			}
		});
		
		return this.transporter;
	}

	async send(targetEmail, { text, html, title }) {
		console.log('[Mail] ========== EMAIL SEND START ==========');
		console.log('[Mail] Target:', targetEmail);
		console.log('[Mail] Subject:', title);
		console.log('[Mail] Timestamp:', new Date().toISOString());

		const transporter = this.getTransporter();
		if (!transporter) {
			console.error('[Mail] Cannot send email - transporter not configured');
			return { status: false, error: new Error('SMTP not configured'), message: 'E-posta servisi yapılandırılmamış' };
		}

		// Use verified sender email or fallback to SMTP_USER
		const fromEmail = process.env.SMTP_FROM_EMAIL || 'gametrackersupportteam@gmail.com';
		const fromName = process.env.SMTP_FROM_NAME || 'Game Tracker';

		console.log('[Mail] From:', `${fromName} <${fromEmail}>`);

		const mailOptions = {
			from: `"${fromName}" <${fromEmail}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};

		console.log('[Mail] Mail options prepared');

		return new Promise((resolve) => {
			console.log('[Mail] Calling sendMail...');
			const startTime = Date.now();
			
			transporter.sendMail(mailOptions, (err, data) => {
				const duration = Date.now() - startTime;
				console.log(`[Mail] sendMail callback received after ${duration}ms`);
				
				if (err) {
					console.error('[Mail] ========== EMAIL SEND FAILED ==========');
					console.error('[Mail] Error message:', err.message);
					console.error('[Mail] Error code:', err.code);
					console.error('[Mail] Duration:', duration + 'ms');
					resolve({ status: false, error: err, message: err.message });
				} else {
					console.log('[Mail] ========== EMAIL SEND SUCCESS ==========');
					console.log('[Mail] Message ID:', data.messageId);
					console.log('[Mail] Response:', data.response);
					console.log('[Mail] Duration:', duration + 'ms');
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
