const language = new URLSearchParams(location.search).get('language');
if (language === 'th' || language === 'en') window.bmsPosLocale.applyAppLanguage(language);
document.documentElement.lang = window.bmsPosLocale.getAppLanguage();
document.querySelector('#loading-heading').textContent = window.bmsPosLocale.posText('กำลังเปิดหน้าขาย');
document.querySelector('#loading-message').textContent = window.bmsPosLocale.posText('กำลังตรวจสอบเซิร์ฟเวอร์และรอให้หน้าขายแสดงผล กรุณารอสักครู่');
