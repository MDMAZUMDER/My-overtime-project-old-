# Temporary Bank SMS Module (`BANK_SMS_MODULE.md`)

> **Status:** Temporary / Experimental, fully isolated on-device module (Automatic Bank SMS Detection).
> **Privacy:** All SMS scanning, rule-based classification, parsing, transaction history, and ephemeral OTP display run 100% locally on the device. Zero network requests, zero Firebase/Firestore uploads, zero full SMS logging, and zero persistent OTP storage.

---

## 1. Files Created

### Frontend Module (`src/modules/bank-sms/`)
- `src/modules/bank-sms/index.ts` — Module barrel export and `BANK_SMS_ROUTE = "/bank-sms"`.
- `src/modules/bank-sms/types.ts` — Isolated TypeScript types for classification confidence (`high | medium | low`), transaction records, currency-separated stats, patterns, permission bundle, and ephemeral OTP state.
- `src/modules/bank-sms/classifier.ts` — 100% local rule-based English & Arabic banking SMS classification engine combining sender ID cues, banking/transaction keywords, amount+currency rules, TrxID/reference detection, OTP rules, promo/chat exclusion, and High/Medium/Low confidence tiers. Never confirms a transaction solely from a number or currency symbol.
- `src/modules/bank-sms/parser.ts` — Local-only English & Arabic SMS parser:
  - Arabic-Indic digit normalization (`٠١٢٣٤٥٦٧٨٩` -> `0-9`), Arabic/English currencies (`SAR`/`ر.س`/`ريال`, `BDT`/`Tk`, `USD`, `AED`, etc.).
  - Balance extraction separated from transaction amount so remaining balance is never confused with transaction amount.
  - Account digit masking (`****1234`) and OTP scrubbing from persisted transaction descriptions.
  - Deterministic non-reversible `SmsDeduplicator` & `createCandidateSmsFingerprints()` covering ±60s clock drift across live broadcasts and Inbox rescans.
- `src/modules/bank-sms/patterns.ts` — Configurable Transaction ID regex rules (including Arabic `مرجع` / `رقم العملية`), stored under isolated key `overtime_bank_sms_patterns_v1`.
- `src/modules/bank-sms/database.ts` — Dedicated IndexedDB database (`overtime_bank_sms_db`) + repository CRUD + in-memory adapter for headless testing.
- `src/modules/bank-sms/processor.ts` — Automatic classification, deduplication, and extraction orchestrator for both full-Inbox historical scans and live `RECEIVE_SMS` broadcasts (without manual sender registration).
- `src/modules/bank-sms/stats.ts` — Automatic bank option derivation, search/date/direction/Review filtering, and strict per-currency statistics calculator (`totalReceived`, `totalSent`, `netAmount`, `transactionCount`).
- `src/modules/bank-sms/clipboard.ts` — Native Android `ClipboardManager` + Web Clipboard API helper.
- `src/modules/bank-sms/nativeBridge.ts` — Isolated Capacitor `registerPlugin("BankSms")` TypeScript bridge (`readAllInboxMessages`, permission status, live listener, clipboard).
- `src/modules/bank-sms/BankSmsScreen.tsx` — Top-level automatic Bank SMS screen with auto-scan on grant/open, **Rescan Inbox** control, ephemeral OTP alert, History, Stats, and Rules tabs.
- `src/modules/bank-sms/components/TransactionHistorySection.tsx` — Filterable/searchable/sortable transaction list (`All`, `Received`, `Sent`, `Payments`, `Review`) with auto-detected bank filter and individual Copy ID actions.
- `src/modules/bank-sms/components/TransactionDetailModal.tsx` — Full detail viewer, manual edit form (promotes edited items out of Review when complete), and delete confirmation.
- `src/modules/bank-sms/components/BankSmsStatsSection.tsx` — Per-currency statistical summary with date range and detected-bank filters.
- `src/modules/bank-sms/components/OtpDetectorSection.tsx` — Ephemeral OTP card with manual **Copy OTP** only (never auto-copied, never saved, auto-expires after 3 minutes or screen exit).
- `src/modules/bank-sms/__tests__/bankSms.test.ts` — Automated unit/classification/deduplication/privacy verification suite.

### Native Android Plugin (`app/src/main/java/My/overtime/app/banksms/`)
- `app/src/main/java/My/overtime/app/banksms/BankSmsPlugin.java` — Native Capacitor plugin running `content://sms/inbox` `ContentResolver.query()` on a background IO `ExecutorService`, implementing `getPermissionStatus`, `requestSmsPermissions`, `openAppSettings`, `readHistoricalSms` (supports full-Inbox scan without pre-selected senders), `listSmsSenders`, `startListening` (`RECEIVE_SMS` `BroadcastReceiver`), `stopListening`, and `copyToClipboard`.

### Documentation
- `BANK_SMS_MODULE.md` — This architecture manifest and removal guide.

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
  - `android.permission.RECEIVE_SMS` — Used to detect newly arriving SMS messages when granted so local rules can classify banking messages immediately.
  - `android.permission.READ_SMS` — Used ONLY when granted to read `content://sms/inbox` locally on a background IO thread and classify past banking SMS automatically.
- **Manifest Hardware Feature Added**:
  - `<uses-feature android:name="android.hardware.telephony" android:required="false" />`
- **Dependencies Added**:
  - **None.** Reuses existing React, TypeScript, Tailwind CSS, Lucide icons, and Capacitor 6 Android packages.

---

## 4. Isolated Local Classification & Storage Architecture

- **Rule-Based Confidence Engine (`classifier.ts`)**:
  - **High confidence**: Automatically categorized into transaction history (or ephemeral OTP card).
  - **Medium confidence**: Saved locally with `needsReview = true` and displayed under the **Review** filter for quick user confirmation/editing.
  - **Low confidence**: Ignored automatically (personal chats, marketing promos, bare numbers/currency symbols without banking context).
- **Duplicate Prevention**: Canonical SHA/FNV fingerprints using normalized sender + normalized body + 60s time buckets with ±1 bucket overlap check prevent duplicates between live `BroadcastReceiver` events and full-Inbox rescans.
- **IndexedDB Database**: `overtime_bank_sms_db` (Version `1`) — completely isolated from Overtime's core `localStorage` keys.
- **Ephemeral OTP Memory**: Held strictly in React `useState`, cleared manually, after 3 minutes (`OTP_RETENTION_MS`), or on unmount; never written to IndexedDB, `localStorage`, or native storage.

---

## 5. Known Android, Classification & Distribution Limitations

- **Rule-Based Boundaries**: Novel bank templates using uncommon abbreviations or missing both explicit keywords and recognizable sender IDs may land in **Review** (Medium confidence) or be ignored; users can edit any record or add custom Transaction ID regex patterns in **OTP & Rules**.
- **Google Play Store Policy**: `RECEIVE_SMS` and `READ_SMS` require Play policy approval for Play Store distribution; direct APK distribution or the built-in offline **Local Bank SMS Analyzer** works independently.
- **Android 10+ Clipboard & Background Limits**: Background apps are restricted from clipboard writes on Android 10+; live auto-copy of Transaction ID works while foregrounded and degrades cleanly to a manual **Copy** button when restricted.

---

## 6. Exact One-Prompt Removal Instructions

To completely remove the temporary Bank SMS module later:

1. Delete directory `src/modules/bank-sms/`
2. Delete directory `app/src/main/java/My/overtime/app/banksms/`
3. Delete `BANK_SMS_MODULE.md`
4. Edit `src/App.tsx`: remove `import { BankSmsScreen } from "./modules/bank-sms";` and `<Route path="bank-sms" element={<BankSmsScreen />} />`.
5. Edit `src/pages/Dashboard.tsx`: remove `MessageSquareText` & `BANK_SMS_ROUTE` imports and the `<Link to={BANK_SMS_ROUTE}>...Bank SMS...</Link>` card.
6. Edit `app/src/main/java/My/overtime/app/MainActivity.java`: remove `import My.overtime.app.banksms.BankSmsPlugin;` and `registerPlugin(BankSmsPlugin.class);`.
7. Edit `app/src/main/AndroidManifest.xml`: remove `RECEIVE_SMS`, `READ_SMS`, and `android.hardware.telephony`.
8. Optionally purge local module storage (`indexedDB.deleteDatabase("overtime_bank_sms_db")` and `localStorage.removeItem("overtime_bank_sms_patterns_v1")`), then rebuild and run `npx cap sync android`.
