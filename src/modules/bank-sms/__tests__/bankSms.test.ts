import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { classifyBankSms, inferSenderInfo } from "../classifier";
import { cloneDefaultPatterns, validateCustomPattern } from "../patterns";
import {
  extractOtp,
  normalizeSenderAddress,
  parseBankSmsAutomatically,
  SmsDeduplicator,
} from "../parser";
import { copyTextToDeviceClipboard } from "../clipboard";
import { createInMemoryBankSmsRepository } from "../database";
import {
  importHistoricalBankSmsBatch,
  processBankSmsMessage,
} from "../processor";
import {
  calculateBankSmsStatistics,
  deriveDetectedSenders,
  filterTransactionsByCriteria,
} from "../stats";
import {
  calculateEntryEarnings,
  calculateHourlyRate,
} from "../../../lib/calculations";
import { DEFAULT_SETTINGS } from "../../../types/app";

test("1 & 2. Automatic historical Inbox scanning & automatic bank sender detection without manual registration", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const clipboardCalls: string[] = [];

  // Mixed Inbox: real English & Arabic bank SMS, OTPs, personal conversation, and number-only/promo SMS
  const mixedInbox = [
    {
      sender: "ALRAJHI",
      body: "Salary credited SAR 5,000.00 from Acme Corp on 01/12/2026 09:00. TrxID: HIST10001. A/C **4821. Avail Bal: SAR 12,500.00",
      timestamp: 1700000100000,
    },
    {
      sender: "bKash",
      body: "Cash In Tk 2,000.00 from Agent successful. TrxID BK55443322. Balance Tk 4,500.00",
      timestamp: 1700000200000,
    },
    {
      // Ordinary personal conversation mentioning money — MUST BE IGNORED
      sender: "+966501112233",
      body: "Hey bro please send me 500 SAR for dinner tonight",
      timestamp: 1700000250000,
    },
    {
      // Number and currency symbol only — MUST BE IGNORED
      sender: "+966559998877",
      body: "SAR 250.00",
      timestamp: 1700000270000,
    },
    {
      // Marketing promo spam — MUST BE IGNORED
      sender: "PROMO_DEALS",
      body: "Congratulations! Win up to 10000 SAR cash offer today! Click here to claim.",
      timestamp: 1700000290000,
    },
    {
      // Historical expired OTP — MUST NOT enter transaction history
      sender: "ALRAJHI",
      body: "Your OTP is 654321 for login at Al Rajhi.",
      timestamp: 1700000300000,
    },
  ];

  const summary = await importHistoricalBankSmsBatch({
    messages: mixedInbox,
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });

  assert.equal(summary.scanned, 6);
  assert.equal(summary.imported, 2);
  assert.equal(clipboardCalls.length, 0);

  const saved = await repo.getAllTransactions();
  assert.equal(saved.length, 2);

  // Automatic friendly bank names inferred cleanly
  const detectedBanks = deriveDetectedSenders(saved).map((d) => d.label);
  assert.ok(detectedBanks.includes("Al Rajhi Bank"));
  assert.ok(detectedBanks.includes("bKash"));
  assert.equal(inferSenderInfo("SNB").inferredBankName, "SNB (AlAhli)");
});

test("3. English and Arabic banking SMS classification, confidence tiers (High/Medium/Low), and anti-false-positive rules", () => {
  const patterns = cloneDefaultPatterns();

  // High confidence Arabic debit SMS with Arabic-Indic numerals and reference number
  const arDebit = parseBankSmsAutomatically(
    {
      sender: "ALRAJHI",
      body: "تم خصم مبلغ ٢٥٠.٥٠ ر.س عملية شراء لدى متجر النور في 2026/12/07 14:30 بطاقة **4321. رقم المرجع: ARB776655. الرصيد المتاح: ٣,١٠٠.٠٠ ر.س",
      timestamp: 1700100000000,
    },
    patterns
  );
  assert.equal(arDebit.classification.category, "transaction");
  assert.equal(arDebit.classification.confidence, "high");
  assert.equal(arDebit.transaction?.amount, 250.5);
  assert.equal(arDebit.transaction?.currency, "SAR");
  assert.equal(arDebit.transaction?.availableBalance, 3100);
  assert.equal(arDebit.transaction?.transactionId, "ARB776655");
  assert.equal(arDebit.transaction?.maskedAccount, "****4321");

  // High confidence Arabic credit SMS
  const arCredit = parseBankSmsAutomatically(
    {
      sender: "SNB",
      body: "حوالة واردة بمبلغ 1500.00 ريال إلى حسابك *4821 من أحمد. رقم المرجع: REF98211 الرصيد: 5000.00 ريال",
      timestamp: 1700100050000,
    },
    patterns
  );
  assert.equal(arCredit.classification.confidence, "high");
  assert.equal(arCredit.transaction?.type, "received");
  assert.equal(arCredit.transaction?.amount, 1500);
  assert.equal(arCredit.transaction?.availableBalance, 5000);

  // Medium confidence -> Balance update only (categorized under Review)
  const balanceUpdate = classifyBankSms(
    {
      sender: "RIYADBANK",
      body: "Account **4821 update: Available Balance: SAR 4,500.00",
      timestamp: 1700100100000,
    },
    patterns
  );
  assert.equal(balanceUpdate.category, "transaction");
  assert.equal(balanceUpdate.confidence, "medium");

  // Low confidence -> Number/currency alone or casual text MUST be ignored
  const numberOnly = classifyBankSms(
    { sender: "Unknown", body: "500.00 SAR", timestamp: 1700100200000 },
    patterns
  );
  assert.equal(numberOnly.category, "unrelated");
  assert.equal(numberOnly.confidence, "low");

  const bankMentionNoTx = classifyBankSms(
    {
      sender: "+966500001111",
      body: "I went to the bank today and brought 500 SAR",
      timestamp: 1700100300000,
    },
    patterns
  );
  assert.equal(bankMentionNoTx.category, "unrelated");
  assert.equal(bankMentionNoTx.confidence, "low");
});

test("4 & 6. Automatic live incoming SMS detection, Sent/Received extraction, auto-copy TrxID, balance separation, and edit/delete", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const clipboardCalls: Array<{ text: string; label: string }> = [];

  const incomingSms = {
    sender: "bKash",
    body: "Transfer sent Tk 1,500.00 to Rahim Enterprise on 07/12/2026 14:20. TrxID BK99887766. Account 01712345678. Available Balance: Tk 8,450.50",
    timestamp: 1700100000000,
  };

  const outcome = await processBankSmsMessage({
    message: incomingSms,
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async (text, label) => {
      clipboardCalls.push({ text, label });
      return { ok: true };
    },
  });

  assert.equal(outcome.status, "processed");
  assert.ok(outcome.transaction);
  const tx = outcome.transaction!;
  assert.equal(tx.senderName, "bKash");
  assert.equal(tx.confidence, "high");
  assert.equal(tx.transactionName, "Rahim Enterprise");
  assert.equal(tx.transactionId, "BK99887766");
  assert.equal(tx.amount, 1500);
  assert.equal(tx.currency, "BDT");
  assert.equal(tx.type, "sent");
  assert.equal(tx.dateISO, "2026-12-07");
  assert.equal(tx.time24, "14:20");
  assert.equal(tx.maskedAccount, "****5678");
  assert.equal(tx.availableBalance, 8450.5);
  assert.equal(tx.balanceCurrency, "BDT");
  assert.equal(tx.copyStatus, "copied_auto");
  assert.deepEqual(clipboardCalls, [
    { text: "BK99887766", label: "Bank Transaction ID" },
  ]);

  // Manual edit updates fields and clears review state if complete
  await repo.upsertTransaction({
    ...tx,
    transactionName: "Rahim Hardware",
    type: "payment",
    updatedAt: Date.now(),
  });
  const fetched = (await repo.getAllTransactions()).find((r) => r.id === tx.id);
  assert.equal(fetched?.transactionName, "Rahim Hardware");
  assert.equal(fetched?.type, "payment");

  // Delete removes record cleanly
  await repo.deleteTransaction(tx.id);
  assert.equal((await repo.getAllTransactions()).length, 0);
});

test("5. OTP separation: English & Arabic banking OTPs display separately, never persist in DB, never auto-copy, manual Copy OTP works", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const clipboardCalls: string[] = [];

  const enOtp = await processBankSmsMessage({
    message: {
      sender: "SNB",
      body: "SNB verification code: 123456 for online login. Do not share.",
      timestamp: 1700200000000,
    },
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });

  assert.equal(enOtp.status, "processed");
  assert.equal(enOtp.otp?.otp, "123456");
  assert.equal(enOtp.otp?.copiedManually, false);
  assert.equal(enOtp.transaction, null);
  assert.equal(clipboardCalls.length, 0);
  assert.equal((await repo.getAllTransactions()).length, 0);

  // Arabic OTP detection
  const arOtp = await processBankSmsMessage({
    message: {
      sender: "ALRAJHI",
      body: "مصرف الراجحي: رمز التحقق ٦٥٤٣٢١ لإتمام العملية بطاقة **4321",
      timestamp: 1700200100000,
    },
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });
  assert.equal(arOtp.status, "processed");
  assert.equal(arOtp.otp?.otp, "654321");
  assert.equal(clipboardCalls.length, 0);
  assert.equal((await repo.getAllTransactions()).length, 0);

  // Manual Copy OTP helper test
  const originalNav = globalThis.navigator;
  const manualCopies: string[] = [];
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (txt: string) => {
          manualCopies.push(txt);
        },
      },
    },
  });
  try {
    const manualRes = await copyTextToDeviceClipboard(arOtp.otp!.otp, "Bank OTP");
    assert.equal(manualRes.ok, true);
    assert.deepEqual(manualCopies, ["654321"]);
  } finally {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNav,
    });
  }

  assert.equal(
    extractOtp("Purchase SAR 1200.00 on card ending 4321 on 07/12/2026."),
    null
  );
  assert.equal(validateCustomPattern("Ref#\\s*([A-Z0-9]{6})").valid, true);
});

test("7. Duplicate prevention works across live incoming SMS and historical Inbox rescan even across clock drift", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();

  // Bucket boundary timestamps (e.g., live BroadcastReceiver fires at :59.5s, Inbox stores at :01.2s next minute)
  const bucketBoundary = 1700040000000; // divisible by 60_000
  const liveMsg = {
    sender: "ALRAJHI",
    body: "Purchase SAR 95.00 at Cafe via mada **4321. Ref: POS990011. Balance: SAR 2,000.00",
    timestamp: bucketBoundary - 500,
  };
  const inboxMsg = {
    sender: "ALRAJHI",
    body: "Purchase SAR 95.00 at Cafe via mada **4321. Ref: POS990011. Balance: SAR 2,000.00",
    timestamp: bucketBoundary + 1200,
  };

  const liveOutcome = await processBankSmsMessage({
    message: liveMsg,
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async () => ({ ok: true }),
  });
  assert.equal(liveOutcome.status, "processed");

  // Historical rescan sees the same message even after fresh in-memory deduplicator (using DB fingerprints)
  const freshDedup = new SmsDeduplicator();
  const rescanSummary = await importHistoricalBankSmsBatch({
    messages: [inboxMsg],
    patterns: cloneDefaultPatterns(),
    deduplicator: freshDedup,
    repository: repo,
    permissionGranted: true,
    copyToClipboard: async () => ({ ok: true }),
  });
  assert.equal(rescanSummary.imported, 0);
  assert.equal(rescanSummary.duplicatesSkipped, 1);
  assert.equal((await repo.getAllTransactions()).length, 1);
});

test("8 & 9. Statistics per currency, permission revocation protection, offline isolation, and Overtime core preserved", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();

  // Denied permission blocks processing & clipboard
  const denied = await processBankSmsMessage({
    message: {
      sender: "ALRAJHI",
      body: "Credited SAR 500.00 TrxID: ARB123456",
      timestamp: 1700300000000,
    },
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: false,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async () => ({ ok: true }),
  });
  assert.equal(denied.status, "permission_denied");
  assert.equal((await repo.getAllTransactions()).length, 0);

  // Per-currency stats & Review filter verification
  const stats = calculateBankSmsStatistics([
    {
      id: "1",
      senderId: "txt:alrajhi",
      senderAddress: "ALRAJHI",
      senderName: "Al Rajhi Bank",
      transactionName: "Salary",
      transactionId: "TX1",
      patternLabel: "TrxID",
      amount: 1000,
      currency: "SAR",
      type: "received",
      dateISO: "2026-12-01",
      time24: "09:00",
      timestamp: 1000,
      maskedAccount: "****1111",
      description: "",
      availableBalance: null,
      balanceCurrency: "",
      confidence: "high",
      classificationReasons: ["bank_sender"],
      needsReview: false,
      uncertainFields: [],
      copyStatus: "not_copied",
      source: "historical",
      fingerprint: "f1",
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: "2",
      senderId: "txt:wise",
      senderAddress: "WISE",
      senderName: "Wise",
      transactionName: "Client",
      transactionId: "TX2",
      patternLabel: "TrxID",
      amount: 300,
      currency: "USD",
      type: "received",
      dateISO: "2026-12-05",
      time24: "15:00",
      timestamp: 3000,
      maskedAccount: "",
      description: "",
      availableBalance: null,
      balanceCurrency: "",
      confidence: "medium",
      classificationReasons: ["amount_with_currency"],
      needsReview: true,
      uncertainFields: [],
      copyStatus: "not_copied",
      source: "historical",
      fingerprint: "f2",
      createdAt: 3000,
      updatedAt: 3000,
    },
  ]);

  assert.equal(stats.byCurrency.length, 2);
  assert.equal(stats.byCurrency.find((r) => r.currency === "SAR")?.netAmount, 1000);
  assert.equal(stats.byCurrency.find((r) => r.currency === "USD")?.netAmount, 300);

  const reviewOnly = filterTransactionsByCriteria(
    [
      {
        id: "2",
        senderId: "txt:wise",
        senderAddress: "WISE",
        senderName: "Wise",
        transactionName: "Client",
        transactionId: "TX2",
        patternLabel: "TrxID",
        amount: 300,
        currency: "USD",
        type: "received",
        dateISO: "2026-12-05",
        time24: "15:00",
        timestamp: 3000,
        maskedAccount: "",
        description: "",
        availableBalance: null,
        balanceCurrency: "",
        confidence: "medium",
        classificationReasons: ["amount_with_currency"],
        needsReview: true,
        uncertainFields: [],
        copyStatus: "not_copied",
        source: "historical",
        fingerprint: "f2",
        createdAt: 3000,
        updatedAt: 3000,
      },
    ],
    { direction: "review" }
  );
  assert.equal(reviewOnly.length, 1);

  // Static privacy & zero-external-transmission audit
  const bankSmsDir = path.resolve(process.cwd(), "src/modules/bank-sms");
  const componentDir = path.join(bankSmsDir, "components");
  const javaPluginPath = path.resolve(
    process.cwd(),
    "app/src/main/java/My/overtime/app/banksms/BankSmsPlugin.java"
  );

  const collectTsFiles = (dir: string): string[] =>
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
      .map((f) => path.join(dir, f));

  const files = [
    ...collectTsFiles(bankSmsDir),
    ...collectTsFiles(componentDir),
    javaPluginPath,
  ];

  const forbidden = [
    /\bfetch\s*\(/,
    /XMLHttpRequest/,
    /new\s+WebSocket/,
    /firebase/i,
    /firestore/i,
    /console\.log\s*\(/,
    /Log\.[diwev]\s*\(/,
    /axios/i,
  ];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf8");
    for (const rule of forbidden) {
      assert.equal(
        rule.test(content),
        false,
        `Forbidden pattern ${rule} in ${path.basename(filePath)}`
      );
    }
  }

  // Existing Overtime calculations unaffected
  const hourly = calculateHourlyRate({
    ...DEFAULT_SETTINGS,
    overtime: {
      currency: "SAR",
      basicSalary: 4800,
      workingDaysPerMonth: 30,
      workingHoursPerDay: 8,
    },
  });
  assert.equal(hourly, 30);
  assert.equal(
    calculateEntryEarnings(
      { id: "ot-1", date: "2026-12-07", hours: 2.5, note: "Shift" },
      hourly
    ),
    75
  );
});
