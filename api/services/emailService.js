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
			SMTP_USER: process.env.SMTP_USER ? 'SET' : 'MISSING',
			SMTP_PASS: process.env.SMTP_PASS ? `SET (${process.env.SMTP_PASS.length} chars)` : 'MISSING',
			NODE_ENV: process.env.NODE_ENV || 'not set'
		});
		
		const cleanPass = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, '') : '';
		
		console.log('[Mail Service] SMTP_PASS cleanup:', {
			original_length: process.env.SMTP_PASS ? process.env.SMTP_PASS.length : 0,
			cleaned_length: cleanPass.length,
			removed_chars: process.env.SMTP_PASS ? process.env.SMTP_PASS.length - cleanPass.length : 0
		});
		
		const smtpConfig = {
			host: 'smtp.gmail.com',
			port: 465,
			secure: true,
			auth: {
				user: process.env.SMTP_USER,
				pass: cleanPass
			},
			tls: {
				rejectUnauthorized: true,
				servername: 'smtp.gmail.com'
			},
			connectionTimeout: 15000,
			greetingTimeout: 10000,
			socketTimeout: 15000,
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
					command: error.command,
					responseCode: error.responseCode,
					response: error.response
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
		console.log('[Mail] From:', process.env.SMTP_USER);
		console.log('[Mail] Timestamp:', new Date().toISOString());

		const mailOptions = {
			from: `"Game Tracker" <${process.env.SMTP_USER}>`,
			to: targetEmail,
			subject: title,
			text: text || '',
			html: html
		};

		console.log('[Mail] Mail options prepared:', {
			from: mailOptions.from,
			to: mailOptions.to,
			subject: mailOptions.subject,
			hasText: !!mailOptions.text,
			hasHtml: !!mailOptions.html
		});

		return new Promise((resolve) => {
			console.log('[Mail] Calling sendMail...');
			const startTime = Date.now();
			
			this.getTransporter().sendMail(mailOptions, (err, data) => {
				const duration = Date.now() - startTime;
				console.log(`[Mail] sendMail callback received after ${duration}ms`);
				
				if (err) {
					console.error('[Mail] ========== EMAIL SEND FAILED ==========');
					console.error('[Mail] Error message:', err.message);
					console.error('[Mail] Error code:', err.code);
					console.error('[Mail] Error command:', err.command);
					console.error('[Mail] Error response:', err.response);
					console.error('[Mail] Error stack:', err.stack);
					console.error('[Mail] Duration:', duration + 'ms');
					resolve({ status: false, error: err, message: err.message });
				} else {
					console.log('[Mail] ========== EMAIL SEND SUCCESS ==========');
					console.log('[Mail] Message ID:', data.messageId);
					console.log('[Mail] Response:', data.response);
					console.log('[Mail] Accepted:', data.accepted);
					console.log('[Mail] Rejected:', data.rejected);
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
