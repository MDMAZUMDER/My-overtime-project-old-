# Temporary Bank SMS Module (`BANK_SMS_MODULE.md`)

> **Status:** Temporary / Experimental, fully isolated on-device module.
> **Privacy:** All SMS parsing, sender selection, transaction history, and OTP display run 100% locally on the device. Zero network requests, zero Firebase/Firestore uploads, and zero persistent OTP storage.

---

## 1. Files Created

### Frontend Module (`src/modules/bank-sms/`)
- `src/modules/bank-sms/index.ts` — Module barrel export and `BANK_SMS_ROUTE = "/bank-sms"`.
- `src/modules/bank-sms/types.ts` — Isolated TypeScript types for senders, 11-field transaction records, currency-separated stats, patterns, permission bundle, and ephemeral OTP state.
- `src/modules/bank-sms/database.ts` — Dedicated IndexedDB database (`overtime_bank_sms_db`) + repository CRUD + in-memory adapter for headless testing.
- `src/modules/bank-sms/patterns.ts` — Configurable Transaction ID regex pattern manager (stored under isolated key `overtime_bank_sms_patterns_v1`; never stores SMS content or OTPs).
- `src/modules/bank-sms/parser.ts` — Local-only SMS parser:
  - Selected-sender matching by text sender ID or normalized phone number.
  - 11-field extraction (`senderName`, optional `transactionName`, `transactionId`, `amount`, `currency`, `type`, `dateISO`, `time24`, `maskedAccount`, `description`, `availableBalance`) without inventing missing fields.
  - Available balance span exclusion so remaining balance is never confused with transaction amount.
  - Account digit masking (`****1234`) and OTP scrubbing from persisted transaction descriptions.
  - Uncertainty flagging (`needsReview`, `uncertainFields`).
  - Deterministic non-reversible `SmsDeduplicator`.
- `src/modules/bank-sms/stats.ts` — Transaction filtering (All/Received/Sent/Payment, sender, date range, search, newest/oldest sort) and strict per-currency statistics calculator (`totalReceived`, `totalSent`, `netAmount`, `transactionCount`).
- `src/modules/bank-sms/clipboard.ts` — Native Android `ClipboardManager` + Web Clipboard API helper.
- `src/modules/bank-sms/nativeBridge.ts` — Isolated Capacitor `registerPlugin("BankSms")` TypeScript bridge.
- `src/modules/bank-sms/processor.ts` — Processing orchestrator for incoming SMS and batch historical imports.
- `src/modules/bank-sms/senderDiscovery.ts` — Inbox sender grouping helper, latest timestamp formatter, and explicit permission/query status feedback builder.
- `src/modules/bank-sms/BankSmsScreen.tsx` — Top-level Bank SMS Manager screen.
- `src/modules/bank-sms/components/SenderManagerSection.tsx` — Inbox sender scanner, search, multi-select, manual sender entry, custom display names, edit, and delete.
- `src/modules/bank-sms/components/TransactionHistorySection.tsx` — Filterable/searchable/sortable transaction list with individual Transaction ID copy buttons.
- `src/modules/bank-sms/components/TransactionDetailModal.tsx` — Full detail viewer, manual edit form, Needs Review indicator, and delete confirmation.
- `src/modules/bank-sms/components/BankSmsStatsSection.tsx` — Per-currency statistical summary with date range and sender filters.
- `src/modules/bank-sms/components/OtpDetectorSection.tsx` — Ephemeral OTP card with manual **Copy OTP** only (never auto-copied, never saved).
- `src/modules/bank-sms/__tests__/bankSms.test.ts` — Automated unit/behavior/privacy verification suite.

### Native Android Plugin (`app/src/main/java/My/overtime/app/banksms/`)
- `app/src/main/java/My/overtime/app/banksms/BankSmsPlugin.java` — Native Capacitor plugin implementing `getPermissionStatus`, `requestSmsPermissions`, `openAppSettings`, `listSmsSenders`, `readHistoricalSms`, `startListening`, `stopListening`, and `copyToClipboard`.

### Documentation
- `BANK_SMS_MODULE.md` — This manifest and removal guide.

---

## 2. Existing Files Modified (Minimal Integration Touchpoints)

1. `src/App.tsx`
   - Imported `BankSmsScreen` from `./modules/bank-sms`.
   - Added `<Route path="bank-sms" element={<BankSmsScreen />} />`.
2. `src/pages/Dashboard.tsx`
   - Imported `MessageSquareText` icon and `BANK_SMS_ROUTE`.
   - Added standalone **Bank SMS** navigation button linking to `/bank-sms`.
3. `app/src/main/java/My/overtime/app/MainActivity.java`
   - Imported `My.overtime.app.banksms.BankSmsPlugin`.
   - Registered `registerPlugin(BankSmsPlugin.class);` in `onCreate`.
4. `app/src/main/AndroidManifest.xml`
   - Added `<uses-permission android:name="android.permission.RECEIVE_SMS" />`
   - Added `<uses-permission android:name="android.permission.READ_SMS" />`
   - Added `<uses-feature android:name="android.hardware.telephony" android:required="false" />`

---

## 3. Permissions, Manifest Entries & Dependencies

- **Manifest Permissions Added**:
  - `android.permission.RECEIVE_SMS` — Used to detect newly arriving SMS messages when the user explicitly grants permission and enables the listener inside the Bank SMS screen.
  - `android.permission.READ_SMS` — Used ONLY when granted by the user to list distinct SMS Inbox sender addresses (`listSmsSenders`) and import past SMS messages belonging to selected senders (`readHistoricalSms`).
- **Manifest Hardware Feature Added**:
  - `<uses-feature android:name="android.hardware.telephony" android:required="false" />` — Ensures non-telephony devices (tablets) remain compatible.
- **Dependencies Added**:
  - **None.** Reuses existing React, TypeScript, Tailwind CSS, Lucide icons, and Capacitor 6 Android packages.

---

## 4. Isolated Local Database & Storage Schema

- **IndexedDB Database**: `overtime_bank_sms_db` (Version `1`) — completely separate from Overtime's `localStorage` keys (`overtime_entries`, `overtime_settings`, `user_profile`, `overtime_history`):
  1. `senders` (`keyPath: "id"`, unique index `normalizedKey`): Stores user-selected bank SMS senders (`address`, `normalizedKey`, `customDisplayName`, `source`, `createdAt`, `updatedAt`).
  2. `transactions` (`keyPath: "id"`, indexes `timestamp`, `senderId`, `type`, `currency`): Stores extracted sanitized transaction records (`senderName`, optional `transactionName`, `transactionId`, `amount`, `currency`, `type`, `dateISO`, `time24`, `maskedAccount` as `****1234`, `description` scrubbed of OTPs, `availableBalance`, `balanceCurrency`, `needsReview`, `uncertainFields`, `fingerprint`).
  3. `processed_fingerprints` (`keyPath: "fingerprint"`): Stores deterministic non-reversible SMS fingerprints (`fingerprint`, `processedAt`) for duplicate import/processing prevention.
- **Non-Sensitive Pattern Config Key (`localStorage`)**:
  - `overtime_bank_sms_patterns_v1` — Stores enabled flags and regex pattern strings for Transaction ID rules only.
- **Ephemeral OTP Memory**:
  - Detected OTP codes are held strictly in React component state (`useState`) and cleared on Clear click or screen unmount. They are never saved to IndexedDB, `localStorage`, or native preferences.

---

## 5. Known Android & Distribution Limitations

- **Google Play Store Policy Notice**: Google Play restricts `RECEIVE_SMS` and `READ_SMS` permissions to apps with an approved core/default SMS or financial declaration. This module is intended for local/direct APK distribution or sideloaded builds; if distributed via Google Play without a Play SMS declaration, remove `RECEIVE_SMS`/`READ_SMS` or rely on the built-in **Local Bank SMS Analyzer** paste input inside the `OTP & Rules` tab.
- **Android 10+ Clipboard Restriction**: Android restricts background clipboard writes; automatic Transaction ID copying works cleanly when the app is active/foregrounded and falls back to status `'copy_failed'` with a manual Copy button if the OS blocks background clipboard access.
- **Android Battery Optimization / Killed App**: Because this module does not run a permanent foreground background service or bypass Android OS execution limits, automatic live SMS capture operates while the Bank SMS module/app is active, and **Import Past SMS** catches any SMS received while the app was closed.

---

## 6. Exact One-Prompt Removal Instructions

To completely remove the temporary Bank SMS module later, delete its isolated packages and revert the 4 touchpoints:

1. Delete directory `src/modules/bank-sms/`
2. Delete directory `app/src/main/java/My/overtime/app/banksms/`
3. Delete `BANK_SMS_MODULE.md`
4. Edit `src/App.tsx`: remove `import { BankSmsScreen } from "./modules/bank-sms";` and `<Route path="bank-sms" element={<BankSmsScreen />} />`.
5. Edit `src/pages/Dashboard.tsx`: remove `MessageSquareText` & `BANK_SMS_ROUTE` imports and the `<Link to={BANK_SMS_ROUTE}>...Bank SMS...</Link>` card.
6. Edit `app/src/main/java/My/overtime/app/MainActivity.java`: remove `import My.overtime.app.banksms.BankSmsPlugin;` and `registerPlugin(BankSmsPlugin.class);`.
7. Edit `app/src/main/AndroidManifest.xml`: remove `RECEIVE_SMS`, `READ_SMS`, and `android.hardware.telephony`.
8. Optionally purge local module storage (`indexedDB.deleteDatabase("overtime_bank_sms_db")` and `localStorage.removeItem("overtime_bank_sms_patterns_v1")`), then rebuild and run `npx cap sync android`.
