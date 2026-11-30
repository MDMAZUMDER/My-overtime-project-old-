<div align="center">

# ⏱️ My Overtime

**সময়ের নিখুঁত হিসাব, স্বচ্ছ আয়ের নিশ্চয়তা**

ওভারটাইম ট্র্যাকিং, স্বয়ংক্রিয় ১.৫x বেতন গণনা, স্মার্ট PDF রিপোর্ট এবং অফলাইন-ফার্স্ট ক্লাউড সিঙ্ক — সবকিছু এক অ্যাপে।

![Version](https://img.shields.io/badge/Version-1.3.3-6366f1?style=for-the-badge)
![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Android-10b981?style=for-the-badge)
![React](https://img.shields.io/badge/React-19-0ea5e9?style=for-the-badge&logo=react&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-6-119eff?style=for-the-badge&logo=capacitor&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%26%20Auth-f59e0b?style=for-the-badge&logo=firebase&logoColor=white)

</div>

---

## ✨ মূল ফিচারসমূহ

- **⏱️ ঘণ্টা ও মিনিট ট্র্যাকিং:** সহজে কাজের ঘণ্টা ও মিনিট যোগ, এডিট এবং সাপ্তাহিক/মাসিক গ্রাফে বিশ্লেষণ।
- **💰 স্বয়ংক্রিয় ১.৫x হিসাব:** মূল বেতন অনুযায়ী সঠিক আওয়ারলি রেট নির্ধারণ ও হিস্টোরিক্যাল রেট সংরক্ষণ।
- **📡 অফলাইন-ফার্স্ট সিঙ্ক:** ইন্টারনেট ছাড়াই ডেটা নিরাপদে সেভ থাকে; অনলাইন হলেই স্বয়ংক্রিয়ভাবে ক্লাউডে সিঙ্ক হয়।
- **📄 স্মার্ট PDF রিপোর্ট:** এক ক্লিকে পরিচ্ছন্ন PDF রিপোর্ট ডাউনলোড ও শেয়ার করার সুবিধা।
- **🔐 নিরাপত্তা ও প্রোফাইল:** বায়োমেট্রিক/PIN অ্যাপ লক, QR প্রোফাইল কার্ড এবং JSON ব্যাকআপ-রিস্টোর।
- **🌍 ৪টি ভাষা ও থিম:** বাংলা, English, العربية এবং اردو সাপোর্টসহ Light/Dark মোড।

---

## 🛠️ প্রযুক্তি (Tech Stack)

| ক্ষেত্র | ব্যবহৃত প্রযুক্তি |
| :--- | :--- |
| **ফ্রন্টএন্ড** | React 19, TypeScript, Tailwind CSS v4, Vite |
| **মোবাইল অ্যাপ** | Capacitor 6 (Android), Native Biometric, Local Notifications |
| **ক্লাউড ও ডেটা** | Firebase Authentication, Cloud Firestore, Offline Queue Sync |
| **রিপোর্ট ও চার্ট** | jsPDF, jsPDF-AutoTable, Recharts |

---

## 🚀 লোকাল সেটআপ ও রান

```bash
# ১. ডিপেন্ডেন্সি ইনস্টল
npm ci

# ২. ডেভেলপমেন্ট সার্ভার চালু
npm run dev

# ৩. প্রোডাকশন বিল্ড ও টাইপ চেক
npm run lint && npm run build

# ৪. অ্যান্ড্রয়েড প্রোজেক্ট সিঙ্ক
npx cap sync android
```

---

## ⚙️ অটোমেটেড বিল্ড (GitHub Actions)

`main` ব্রাঞ্চে কোড পুশ করলেই স্বয়ংক্রিয়ভাবে:
1. **Debug & Release APK** বিল্ড হয়ে GitHub Artifacts-এ যুক্ত হয়।
2. **Firebase Hosting** ও **OTA Update** বান্ডেল ডিপ্লয় হয়।

> **প্রয়োজনীয় GitHub Secrets:** `FIREBASE_SERVICE_ACCOUNT_MY_OVERTIME_APP` এবং ঐচ্ছিকভাবে `GOOGLE_SERVICES_JSON` ও রিলিজ সাইনিং কীসমূহ (`ANDROID_KEYSTORE_*`)।

---

<div align="center">

**My Overtime** • তৈরি করা হয়েছে নির্ভুল সময় ও শ্রমের মূল্যায়নের জন্য ❤️

</div>
