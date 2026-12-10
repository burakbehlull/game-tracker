require('dotenv').config();
const { sendEmail, getEmailTemplate } = require('../services/emailService');

async function testBrevoAPI() {
  console.log('========================================');
  console.log('BREVO API TEST');
  console.log('========================================\n');
  
  console.log('Configuration:');
  console.log('BREVO_API_KEY:', process.env.BREVO_API_KEY ? `SET (${process.env.BREVO_API_KEY.length} chars)` : 'MISSING');
  console.log('SMTP_FROM_EMAIL:', process.env.SMTP_FROM_EMAIL);
  console.log('SMTP_FROM_NAME:', process.env.SMTP_FROM_NAME);
  console.log('\n========================================\n');
  
  try {
    // Test 1: Registration verification email
    console.log('TEST 1: Registration Verification Email');
    const verificationCode = '123456';
    const htmlEmail1 = getEmailTemplate(
      'Game Tracker - E-posta Doğrulama',
      'Kaydını tamamlamak için aşağıdaki 6 haneli doğrulama kodunu uygulamaya gir:',
      verificationCode
    );
    
    const result1 = await sendEmail(
      '', // Test email
      'Game Tracker - E-posta Doğrulama Kodu',
      htmlEmail1
    );
    
    console.log('\nResult 1:', result1.status ? '✅ SUCCESS' : '❌ FAILED');
    if (!result1.status) console.error('Error:', result1.message);
    console.log('\n========================================\n');
    
    // Test 2: Forgot password email
    console.log('TEST 2: Forgot Password Email');
    const resetUrl = '';
    const content = 'Şifreni sıfırlamak için bir talepte bulundun. Lütfen işlemi tamamlamak için aşağıdaki bağlantıya tıkla.';
    const htmlEmail2 = getEmailTemplate('Şifre Sıfırlama', content, null) + 
      `<div style="text-align: center; margin-top: 20px;">
        <a href="${resetUrl}" style="background-color: #8b5cf6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">Şifremi Sıfırla</a>
      </div>`;
    
    const result2 = await sendEmail(
      'burakyabgu@gmail.com',
      'Game Tracker - Şifre Sıfırlama',
      htmlEmail2
    );
    
    console.log('\nResult 2:', result2.status ? '✅ SUCCESS' : '❌ FAILED');
    if (!result2.status) console.error('Error:', result2.message);
    console.log('\n========================================\n');
    
    if (result1.status && result2.status) {
      console.log('✅ ALL TESTS PASSED - Brevo API is working!');
      console.log('You should receive 2 emails at: burakyabgu@gmail.com');
    } else {
      console.error('❌ SOME TESTS FAILED');
      if (!result1.status) console.error('Registration email failed');
      if (!result2.status) console.error('Forgot password email failed');
    }
    
  } catch (error) {
    console.error('❌ TEST ERROR:', error);
  }
  
  process.exit(0);
}

testBrevoAPI();
