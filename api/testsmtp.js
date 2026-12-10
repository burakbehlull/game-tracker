require('dotenv').config();
const path = require('path');

// Load .env from current directory and parent
if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
  require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
}

const { sendEmail, getEmailTemplate } = require('./services/emailService');

console.log('========================================');
console.log('SMTP Test Script');
console.log('========================================\n');

console.log('SMTP Configuration:');
console.log('  HOST:', process.env.SMTP_HOST || 'smtp.gmail.com (default)');
console.log('  PORT:', process.env.SMTP_PORT || '465 (default)');
console.log('  USER:', process.env.SMTP_USER || 'NOT SET');
console.log('  PASS:', process.env.SMTP_PASS ? '***' + process.env.SMTP_PASS.slice(-4) : 'NOT SET');
console.log('\n========================================\n');

async function testSMTP() {
  try {
    console.log('[Test] Preparing test email...');
    
    const testEmail = 'burakyabgu@gmail.com';
    const testCode = '123456';
    
    const htmlContent = getEmailTemplate(
      'Test Email - SMTP Configuration Test',
      'Bu bir test emailidir. SMTP yapılandırmanız doğru çalışıyor!',
      testCode
    );

    console.log('[Test] Sending email to:', testEmail);
    console.log('[Test] Subject: Game Tracker - SMTP Test');
    console.log('[Test] Verification Code:', testCode);
    console.log('\n[Test] Please wait...\n');

    const startTime = Date.now();
    const result = await sendEmail(
      testEmail,
      'Game Tracker - SMTP Test',
      htmlContent
    );
    const duration = Date.now() - startTime;

    console.log('\n========================================');
    if (result.status) {
      console.log('✅ EMAIL SENT SUCCESSFULLY!');
      console.log('========================================');
      console.log('Message ID:', result.data.messageId);
      console.log('Response:', result.data.response);
      console.log('Accepted:', result.data.accepted);
      console.log('Rejected:', result.data.rejected);
      console.log('Duration:', duration + 'ms');
      console.log('========================================\n');
      console.log('✅ SMTP yapılandırması ÇALIŞIYOR!');
      console.log('📧 Lütfen', testEmail, 'adresini kontrol edin.');
    } else {
      console.log('❌ EMAIL SEND FAILED!');
      console.log('========================================');
      console.log('Error Message:', result.message || result.error?.message);
      console.log('Error Code:', result.error?.code);
      console.log('Duration:', duration + 'ms');
      console.log('========================================\n');
      console.log('❌ SMTP yapılandırması ÇALIŞMIYOR!');
      console.log('⚠️  Lütfen SMTP ayarlarınızı kontrol edin.');
      
      if (result.error?.code === 'ETIMEDOUT' || result.error?.code === 'ESOCKET') {
        console.log('\n💡 Tavsiye:');
        console.log('   - Gmail SMTP (port 465/587) Render.com\'da engellenmiş olabilir');
        console.log('   - Brevo SMTP kullanmayı deneyin: smtp-relay.brevo.com:587');
      }
    }
  } catch (error) {
    console.log('\n========================================');
    console.log('❌ UNEXPECTED ERROR!');
    console.log('========================================');
    console.error('Error:', error.message);
    console.error('Stack:', error.stack);
    console.log('========================================');
  }
}

// Run test
testSMTP().then(() => {
  console.log('\n[Test] Script completed.');
  process.exit(0);
}).catch((err) => {
  console.error('\n[Test] Script error:', err);
  process.exit(1);
});
