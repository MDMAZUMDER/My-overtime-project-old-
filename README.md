<div align="center">

# My Overtime

**Accurate time tracking and transparent earnings calculation**

Track overtime hours and minutes, calculate salary-based pay, export clean PDF reports, and sync seamlessly with offline-first cloud storage.

![Version](https://img.shields.io/badge/Version-1.3.3-6366f1?style=for-the-badge)
![Platform](https://img.shields.io/badge/Platform-Web%20%7C%20Android-10b981?style=for-the-badge)
![React](https://img.shields.io/badge/React-19-0ea5e9?style=for-the-badge&logo=react&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-6-119eff?style=for-the-badge&logo=capacitor&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Firestore%20%26%20Auth-f59e0b?style=for-the-badge&logo=firebase&logoColor=white)

</div>

---

## Key Features

- **Hours & Minutes Tracking:** Log, edit, and review daily overtime with weekly and monthly analytics charts.
- **Automatic Overtime Calculation:** Computes hourly overtime rates from your basic salary while preserving historical rates for saved entries.
- **Offline-First Cloud Sync:** Saves entries locally right away and automatically syncs pending changes to Firebase when connected.
- **PDF Reports:** Generate, download, and share clean overtime summary reports in one tap.
- **Security & Profile:** App lock with biometric/PIN support, QR profile card, and JSON backup/restore.
- **Multi-Language & Theme:** Supports English, Bengali, Arabic, and Urdu with Light, Dark, and System themes.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Tailwind CSS v4, Vite |
| **Mobile** | Capacitor 6 (Android), Native Biometric, Local Notifications |
| **Backend & Sync** | Firebase Authentication, Cloud Firestore, Offline Sync Queue |
| **Reports & Charts** | jsPDF, jsPDF-AutoTable, Recharts |

---

## Local Setup

```bash
# 1. Install dependencies
npm ci

# 2. Start development server
npm run dev

# 3. Type check and production build
npm run lint && npm run build

# 4. Sync Android project
npx cap sync android
```

---

## Automated Builds (GitHub Actions)

Pushing to the `main` branch automatically:
1. Builds **Debug and Release APKs** and uploads them as GitHub Actions artifacts.
2. Deploys the web bundle and OTA update package to **Firebase Hosting**.

> **Required GitHub Secrets:** `FIREBASE_SERVICE_ACCOUNT_MY_OVERTIME_APP`, and optionally `GOOGLE_SERVICES_JSON` and release signing keys (`ANDROID_KEYSTORE_*`).

---

<div align="center">

**My Overtime** — Built for reliable time and earnings tracking

</div>
