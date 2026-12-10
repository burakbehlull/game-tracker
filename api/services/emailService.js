const https = require('https');

class BrevoMailService {
	async send(targetEmail, { html, title }) {
		console.log('[Brevo Mail] ========== EMAIL SEND START ==========');
		console.log('[Brevo Mail] Target:', targetEmail);
		console.log('[Brevo Mail] Subject:', title);
		console.log('[Brevo Mail] Timestamp:', new Date().toISOString());

		const apiKey = process.env.BREVO_API_KEY;
		if (!apiKey) {
			console.error('[Brevo Mail] API key missing!');
			return { 
				status: false, 
				error: new Error('BREVO_API_KEY not configured'), 
				message: 'E-posta servisi yapılandırılmamış' 
			};
		}

		// Clean API key - remove any whitespace or special characters
		const cleanApiKey = apiKey.trim().replace(/[\r\n\t]/g, '');

		const fromEmail = process.env.SMTP_FROM_EMAIL || 'gametrackersupportteam@gmail.com';
		const fromName = process.env.SMTP_FROM_NAME || 'Game Tracker';

		console.log('[Brevo Mail] From:', `${fromName} <${fromEmail}>`);
		console.log('[Brevo Mail] API Key length:', cleanApiKey.length);

		const payload = JSON.stringify({
			sender: { name: fromName, email: fromEmail },
			to: [{ email: targetEmail }],
			subject: title,
			htmlContent: html
		});

		const options = {
			hostname: 'api.brevo.com',
			port: 443,
			path: '/v3/smtp/email',
			method: 'POST',
			headers: {
				'accept': 'application/json',
				'api-key': cleanApiKey,
				'content-type': 'application/json',
				'content-length': Buffer.byteLength(payload)
			}
		};

		return new Promise((resolve) => {
			const startTime = Date.now();
			console.log('[Brevo Mail] Sending API request...');

			const req = https.request(options, (res) => {
				const duration = Date.now() - startTime;
				let data = '';

				res.on('data', (chunk) => {
					data += chunk;
				});

				res.on('end', () => {
					console.log(`[Brevo Mail] Response received after ${duration}ms`);
					console.log('[Brevo Mail] Status code:', res.statusCode);

					if (res.statusCode === 201) {
						const response = JSON.parse(data);
						console.log('[Brevo Mail] ========== EMAIL SEND SUCCESS ==========');
						console.log('[Brevo Mail] Message ID:', response.messageId);
						console.log('[Brevo Mail] Duration:', duration + 'ms');
						resolve({ status: true, data: response });
					} else {
						console.error('[Brevo Mail] ========== EMAIL SEND FAILED ==========');
						console.error('[Brevo Mail] Status:', res.statusCode);
						console.error('[Brevo Mail] Response:', data);
						console.error('[Brevo Mail] Duration:', duration + 'ms');
						resolve({ 
							status: false, 
							error: new Error(`Brevo API error: ${res.statusCode}`),
							message: `E-posta gönderilemedi (HTTP ${res.statusCode})` 
						});
					}
				});
			});

			req.on('error', (err) => {
				const duration = Date.now() - startTime;
				console.error('[Brevo Mail] ========== EMAIL SEND FAILED ==========');
				console.error('[Brevo Mail] Error:', err.message);
				console.error('[Brevo Mail] Duration:', duration + 'ms');
				resolve({ 
					status: false, 
					error: err, 
					message: err.message 
				});
			});

			req.write(payload);
			req.end();
		});
	}
}

const mailService = new BrevoMailService();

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
