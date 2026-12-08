# 📧 Brevo (Sendinblue) SMTP Kurulum Rehberi

## Neden Brevo?
- ✅ **300 email/gün ücretsiz** (Gmail'den daha fazla!)
- ✅ **Render.com ile mükemmel çalışır** (port 587 destekli)
- ✅ **Kolay kurulum** (5 dakika)
- ✅ **Email analytics** (açılma/tıklama istatistikleri)
- ✅ **Yüksek deliverability** (spam'e düşmez)

---

## 🚀 Kurulum Adımları (5 dakika)

### 1️⃣ Brevo Hesabı Aç (2 dakika)

1. **https://app.brevo.com** adresine git
2. **Sign up for free** tıkla
3. Email ve şifre ile kayıt ol
4. Email doğrulaması yap

### 2️⃣ SMTP Bilgilerini Al (2 dakika)

1. Brevo dashboard'una giriş yap
2. Sağ üstten **Profil ikonu** → **SMTP & API** tıkla
3. **SMTP** sekmesine geç
4. Şu bilgileri not al:
   ```
   Server: smtp-relay.brevo.com
   Port: 587
   Login: (senin email adresin)
   Password: (SMTP Key - henüz yoksa "Create a new SMTP key" tıkla)
   ```

### 3️⃣ Sender Email Doğrula (1 dakika)

1. Sol menüden **Senders** → **Domains** tıkla
2. **Add a sender** tıkla
3. Email gir: `gametrackersupportteam@gmail.com`
4. Doğrulama emailini kontrol et ve onayla

---

## ⚙️ Render.com Environment Variables

Render.com dashboard'unda **Environment** sekmesine şunları ekle:

```env
SMTP_HOST=smtp-relay.brevo.com
SMTP_PORT=587
SMTP_USER=your_brevo_login_email@gmail.com
SMTP_PASS=your_brevo_smtp_key
SMTP_FROM_EMAIL=gametrackersupportteam@gmail.com
SMTP_FROM_NAME=Game Tracker
```

**ÖNEMLİ:**
- `SMTP_USER`: Brevo'ya kayıt olduğun email
- `SMTP_PASS`: Brevo'dan aldığın SMTP key (email şifresi DEĞİL!)
- `SMTP_FROM_EMAIL`: Doğruladığın gönderici email

---

## 🧪 Test

1. Render.com'da environment variables'ları kaydet
2. Deploy'u yeniden başlat
3. Yeni kullanıcı kaydı yap
4. Loglarda şunu göreceksin:
   ```
   [Mail Service] SMTP yapılandırması yüklendi
   [Mail Service] SMTP bağlantısı başarılı!
   [Mail Başarılı] user@example.com - ID: <message-id>
   ```

---

## 📊 Brevo Dashboard'da Email Takibi

- **Campaigns** → **Statistics**: Email istatistikleri
- **Transactional** → **Logs**: Gönderilen emailler
- Açılma oranları, tıklama oranları, bounce raporları

---

## 🔥 Alternatif Ücretsiz SMTP Servisleri

Eğer Brevo çalışmazsa:

### **Mailgun** (100 email/gün ücretsiz)
```env
SMTP_HOST=smtp.mailgun.org
SMTP_PORT=587
SMTP_USER=postmaster@your-domain.mailgun.org
SMTP_PASS=your_mailgun_smtp_password
```

### **Elastic Email** (100 email/gün ücretsiz)
```env
SMTP_HOST=smtp.elasticemail.com
SMTP_PORT=2525
SMTP_USER=your_elastic_email_username
SMTP_PASS=your_elastic_email_api_key
```

### **SMTP2GO** (1000 email/ay ücretsiz)
```env
SMTP_HOST=mail.smtp2go.com
SMTP_PORT=587
SMTP_USER=your_smtp2go_username
SMTP_PASS=your_smtp2go_password
```

---

## 🆘 Sorun Giderme

### "Authentication failed" hatası
- SMTP_USER ve SMTP_PASS'i kontrol et
- Brevo dashboard'da SMTP key'i yeniden oluştur

### "Connection timeout" hatası
- Render.com'da port 587'nin açık olduğundan emin ol
- SMTP_PORT=2525 dene (bazı cloud platformlar 587'yi engeller)

### Email gelmiyor
- Spam klasörünü kontrol et
- Brevo dashboard'da email loglarını kontrol et
- Sender email'in doğrulandığından emin ol

---

**Brevo hesabını aç ve 5 dakikada kur! 🚀**
