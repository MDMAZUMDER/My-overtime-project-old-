import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cloneDefaultPatterns, validateCustomPattern } from "../patterns";
import {
  extractOtp,
  matchSelectedSender,
  normalizeSenderAddress,
  parseBankSmsWithSenders,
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
  filterTransactionsByCriteria,
} from "../stats";
import {
  buildInboxScanFeedback,
  formatSenderLastSeen,
  groupInboxRecordsBySender,
} from "../senderDiscovery";
import { BankSenderRecord, RawInboxSmsRecord } from "../types";
import {
  calculateEntryEarnings,
  calculateHourlyRate,
} from "../../../lib/calculations";
import { DEFAULT_SETTINGS } from "../../../types/app";

function makeSender(
  id: string,
  address: string,
  customDisplayName: string,
  source: "sms" | "manual" = "sms"
): BankSenderRecord {
  const now = 1700000000000;
  return {
    id,
    address,
    normalizedKey: normalizeSenderAddress(address),
    customDisplayName,
    source,
    createdAt: now,
    updatedAt: now,
  };
}

test("1 & 2 & 3. Sender selection by name, phone number (including local/international matching), and manual entry", async () => {
  const repo = createInMemoryBankSmsRepository();

  const nameSender = makeSender("s1", "ALRAJHI", "Al Rajhi Salary", "sms");
  const phoneSender = makeSender("s2", "+966501234567", "MFS Agent", "manual");
  await repo.upsertSender(nameSender);
  await repo.upsertSender(phoneSender);

  const saved = await repo.getAllSenders();
  assert.equal(saved.length, 2);

  // Match by sender name case-insensitively
  assert.equal(matchSelectedSender("alrajhi", saved)?.id, "s1");
  // Match by phone number in local format (0501234567 vs +966501234567)
  assert.equal(matchSelectedSender("0501234567", saved)?.id, "s2");
  // Ignore unselected sender
  assert.equal(matchSelectedSender("UNKNOWN_PROMO", saved), null);
});

test("4 & 12. Historical SMS import stores past transactions without duplicates and without clobbering clipboard", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const sender = makeSender("s1", "ALRAJHI", "Al Rajhi Bank", "sms");
  await repo.upsertSender(sender);

  const clipboardCalls: string[] = [];

  const historicalBatch = [
    {
      sender: "ALRAJHI",
      body: "Salary credited SAR 5,000.00 from Acme Corp on 01/12/2026 09:00. TrxID: HIST10001. A/C **4821. Avail Bal: SAR 12,500.00",
      timestamp: 1700000100000,
      messageId: "hist-msg-1",
    },
    {
      sender: "ALRAJHI",
      body: "Purchase of SAR 120.00 at Market on 02/12/2026 18:15 via Card **4821. Ref: RRN88210. Balance: SAR 12,380.00",
      timestamp: 1700000200000,
      messageId: "hist-msg-2",
    },
    {
      // OTP-only SMS must NOT pollute transaction history
      sender: "ALRAJHI",
      body: "Your OTP is 000000 for login at Al Rajhi.",
      timestamp: 1700000300000,
      messageId: "hist-msg-otp",
    },
    {
      // Unselected sender must be ignored
      sender: "RANDOM_ADS",
      body: "Win SAR 10000 today TrxID: SPAM11111",
      timestamp: 1700000400000,
      messageId: "hist-msg-spam",
    },
  ];

  const summary1 = await importHistoricalBankSmsBatch({
    messages: historicalBatch,
    selectedSenders: [sender],
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });

  assert.equal(summary1.imported, 2);
  assert.equal(clipboardCalls.length, 0);

  const allTxs = await repo.getAllTransactions();
  assert.equal(allTxs.length, 2);

  // Re-importing same historical batch must block all duplicates
  const summary2 = await importHistoricalBankSmsBatch({
    messages: historicalBatch,
    selectedSenders: [sender],
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });
  assert.equal(summary2.imported, 0);
  assert.equal(summary2.duplicatesSkipped, 2);
  assert.equal((await repo.getAllTransactions()).length, 2);
});

test("5, 6, 7, 8, 9, 10, 11. Incoming SMS extraction, auto-copy TrxID, Received/Sent, balance separation, optional name, and manual edit/delete", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const sender = makeSender("s-bkash", "bKash", "bKash Wallet", "sms");
  const clipboardCalls: Array<{ text: string; label: string }> = [];

  const incomingSms = {
    sender: "bKash",
    body: "Transfer sent Tk 1,500.00 to Rahim Enterprise on 07/12/2026 14:20. TrxID BK99887766. Account 01712345678. Available Balance: Tk 8,450.50",
    timestamp: 1700100000000,
  };

  const outcome = await processBankSmsMessage({
    message: incomingSms,
    selectedSenders: [sender],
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
  assert.equal(tx.senderName, "bKash Wallet");
  assert.equal(tx.transactionName, "Rahim Enterprise");
  assert.equal(tx.transactionId, "BK99887766");
  assert.equal(tx.amount, 1500);
  assert.equal(tx.currency, "BDT");
  assert.equal(tx.type, "sent");
  assert.equal(tx.dateISO, "2026-12-07");
  assert.equal(tx.time24, "14:20");
  // Full account number must NEVER be stored unmasked
  assert.equal(tx.maskedAccount, "****5678");
  // Balance distinguished from transaction amount
  assert.equal(tx.availableBalance, 8450.5);
  assert.equal(tx.balanceCurrency, "BDT");
  assert.equal(tx.copyStatus, "copied_auto");
  assert.deepEqual(clipboardCalls, [
    { text: "BK99887766", label: "Bank Transaction ID" },
  ]);

  // Missing optional fields must stay empty / null, never invented
  const minimalSms = parseBankSmsWithSenders(
    {
      sender: "bKash",
      body: "Cash In 250.00",
      timestamp: 0,
    },
    [sender],
    cloneDefaultPatterns()
  );
  assert.equal(minimalSms.transaction?.transactionName, "");
  assert.equal(minimalSms.transaction?.transactionId, "");
  assert.equal(minimalSms.transaction?.currency, "");
  assert.equal(minimalSms.transaction?.type, "received");
  assert.equal(minimalSms.transaction?.needsReview, true);

  // Manual edit updates optional name and fields cleanly
  const edited = {
    ...tx,
    transactionName: "Rahim Hardware",
    type: "payment" as const,
    updatedAt: Date.now(),
  };
  await repo.upsertTransaction(edited);
  const fetched = (await repo.getAllTransactions()).find((r) => r.id === tx.id);
  assert.equal(fetched?.transactionName, "Rahim Hardware");
  assert.equal(fetched?.type, "payment");

  // Delete removes record cleanly
  await repo.deleteTransaction(tx.id);
  assert.equal((await repo.getAllTransactions()).length, 0);
});

test("13. Statistics calculate per-currency totals cleanly without mixing currencies", () => {
  const sarSender = makeSender("s1", "ALRAJHI", "Al Rajhi");
  const usdSender = makeSender("s2", "WISE", "Wise");

  const sampleTxs = [
    {
      id: "1",
      senderId: sarSender.id,
      senderAddress: "ALRAJHI",
      senderName: "Al Rajhi",
      transactionName: "Salary",
      transactionId: "TX1",
      patternLabel: "TrxID",
      amount: 1000,
      currency: "SAR",
      type: "received" as const,
      dateISO: "2026-12-01",
      time24: "09:00",
      timestamp: 1000,
      maskedAccount: "****1111",
      description: "",
      availableBalance: null,
      balanceCurrency: "",
      needsReview: false,
      uncertainFields: [],
      copyStatus: "not_copied" as const,
      source: "historical" as const,
      fingerprint: "f1",
      createdAt: 1000,
      updatedAt: 1000,
    },
    {
      id: "2",
      senderId: sarSender.id,
      senderAddress: "ALRAJHI",
      senderName: "Al Rajhi",
      transactionName: "Groceries",
      transactionId: "TX2",
      patternLabel: "TrxID",
      amount: 250,
      currency: "SAR",
      type: "payment" as const,
      dateISO: "2026-12-02",
      time24: "12:00",
      timestamp: 2000,
      maskedAccount: "****1111",
      description: "",
      availableBalance: null,
      balanceCurrency: "",
      needsReview: false,
      uncertainFields: [],
      copyStatus: "not_copied" as const,
      source: "historical" as const,
      fingerprint: "f2",
      createdAt: 2000,
      updatedAt: 2000,
    },
    {
      id: "3",
      senderId: usdSender.id,
      senderAddress: "WISE",
      senderName: "Wise",
      transactionName: "Client",
      transactionId: "TX3",
      patternLabel: "TrxID",
      amount: 300,
      currency: "USD",
      type: "received" as const,
      dateISO: "2026-12-05",
      time24: "15:00",
      timestamp: 3000,
      maskedAccount: "",
      description: "",
      availableBalance: null,
      balanceCurrency: "",
      needsReview: false,
      uncertainFields: [],
      copyStatus: "not_copied" as const,
      source: "historical" as const,
      fingerprint: "f3",
      createdAt: 3000,
      updatedAt: 3000,
    },
  ];

  const stats = calculateBankSmsStatistics(sampleTxs);
  assert.equal(stats.totalCount, 3);
  assert.equal(stats.byCurrency.length, 2);

  const sar = stats.byCurrency.find((r) => r.currency === "SAR")!;
  const usd = stats.byCurrency.find((r) => r.currency === "USD")!;
  assert.equal(sar.totalReceived, 1000);
  assert.equal(sar.totalSent, 250);
  assert.equal(sar.netAmount, 750);
  assert.equal(usd.totalReceived, 300);
  assert.equal(usd.totalSent, 0);
  assert.equal(usd.netAmount, 300);

  // Filter by date range & search & sort
  const ranged = filterTransactionsByCriteria(sampleTxs, {
    startDate: "2026-12-02",
    endDate: "2026-12-05",
    sortOrder: "oldest",
  });
  assert.deepEqual(
    ranged.map((t) => t.id),
    ["2", "3"]
  );
});

test("14. OTP detection works for selected senders, never stores in DB, and never auto-copies", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const sender = makeSender("s1", "SNB", "SNB Bank");
  const clipboardCalls: string[] = [];

  const otpOutcome = await processBankSmsMessage({
    message: {
      sender: "SNB",
      body: "SNB verification code: 123456 for online login. Do not share.",
      timestamp: 1700200000000,
    },
    selectedSenders: [sender],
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

  assert.equal(otpOutcome.status, "processed");
  assert.equal(otpOutcome.otp?.otp, "123456");
  assert.equal(otpOutcome.otp?.copiedManually, false);
  // Zero auto-copy, zero persistence in transactions DB
  assert.equal(clipboardCalls.length, 0);
  assert.equal((await repo.getAllTransactions()).length, 0);

  // Also test manual Copy OTP helper directly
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
    const manualRes = await copyTextToDeviceClipboard(otpOutcome.otp!.otp, "Bank OTP");
    assert.equal(manualRes.ok, true);
    assert.deepEqual(manualCopies, ["123456"]);
  } finally {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNav,
    });
  }

  // Arabic OTP + money/card false-positive protection
  assert.equal(
    extractOtp("مصرف الراجحي: رمز التحقق 654321 لإتمام العملية بطاقة 4321"),
    "654321"
  );
  assert.equal(
    extractOtp("Purchase SAR 1200.00 on card ending 4321 on 07/12/2026."),
    null
  );
  assert.equal(validateCustomPattern("Ref#\\s*([A-Z0-9]{6})").valid, true);
});

test("15. Static privacy & isolation audit: zero network calls, zero Firebase, zero OTP persistence, zero SMS logging", () => {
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
});

test("16. Permission denial and revocation block all processing and clipboard actions", async () => {
  const repo = createInMemoryBankSmsRepository();
  const dedup = new SmsDeduplicator();
  const sender = makeSender("s1", "ALRAJHI", "Al Rajhi");
  const clipboardCalls: string[] = [];

  const denied = await processBankSmsMessage({
    message: {
      sender: "ALRAJHI",
      body: "Credited SAR 500.00 TrxID: ARB123456",
      timestamp: 1700300000000,
    },
    selectedSenders: [sender],
    patterns: cloneDefaultPatterns(),
    deduplicator: dedup,
    repository: repo,
    permissionGranted: false,
    source: "incoming",
    autoCopyTransactionId: true,
    copyToClipboard: async (text) => {
      clipboardCalls.push(text);
      return { ok: true };
    },
  });

  assert.equal(denied.status, "permission_denied");
  assert.equal(clipboardCalls.length, 0);
  assert.equal((await repo.getAllTransactions()).length, 0);
});

test("17. Existing Overtime calculations and settings remain completely intact", () => {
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

test("18. Inbox sender discovery groups unique senders, latest date, counts, multi-select, refresh, and historical import", async () => {
  const initialRecords: RawInboxSmsRecord[] = [
    {
      id: "1",
      address: "ALRAJHI",
      body: "Credited SAR 2,000.00 TrxID: ARB1001",
      date: 1700000100000,
    },
    {
      id: "2",
      address: "alrajhi",
      body: "Purchase SAR 50.00 TrxID: ARB1002",
      date: 1700000500000,
    },
    {
      id: "3",
      address: "+966501234567",
      body: "Sent SAR 300.00 Ref: TX9911",
      date: 1700000300000,
    },
  ];

  // Grouped unique senders sorted by latest message date descending
  const scan1 = groupInboxRecordsBySender(initialRecords, true);
  assert.equal(scan1.status, "loaded");
  assert.equal(scan1.totalRecords, 3);
  assert.equal(scan1.senders.length, 2);
  assert.equal(scan1.senders[0].address, "ALRAJHI");
  assert.equal(scan1.senders[0].messageCount, 2);
  assert.equal(scan1.senders[0].lastSeenAt, 1700000500000);
  assert.equal(scan1.senders[1].address, "+966501234567");
  assert.equal(scan1.senders[1].messageCount, 1);
  assert.notEqual(formatSenderLastSeen(scan1.senders[0].lastSeenAt), "Date unavailable");

  const loadedFeedback = buildInboxScanFeedback(scan1, "granted", true);
  assert.equal(loadedFeedback.title, "Sender list successfully loaded");
  assert.equal(loadedFeedback.tone, "success");

  // Multi-select multiple discovered senders directly without prior manual registration
  const repo = createInMemoryBankSmsRepository();
  for (const discovered of scan1.senders) {
    await repo.upsertSender({
      id: `sender-${discovered.address}`,
      address: discovered.address,
      normalizedKey: normalizeSenderAddress(discovered.address),
      customDisplayName: discovered.address,
      source: "sms",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  const selected = await repo.getAllSenders();
  assert.equal(selected.length, 2);

  // Historical import works immediately after selecting discovered senders
  const summary = await importHistoricalBankSmsBatch({
    messages: initialRecords.map((r) => ({
      sender: r.address || "",
      body: r.body || "",
      timestamp: r.date,
      messageId: r.id,
    })),
    selectedSenders: selected,
    patterns: cloneDefaultPatterns(),
    deduplicator: new SmsDeduplicator(),
    repository: repo,
    permissionGranted: true,
    copyToClipboard: async () => ({ ok: true }),
  });
  assert.equal(summary.imported, 3);

  // Refresh/re-scan picks up newly arrived Inbox sender
  const updatedRecords: RawInboxSmsRecord[] = [
    ...initialRecords,
    {
      id: "4",
      address: "bKash",
      body: "Received Tk 900.00 TrxID: BK771122",
      date: 1700000900000,
    },
  ];
  const scan2 = groupInboxRecordsBySender(updatedRecords, true);
  assert.equal(scan2.senders.length, 3);
  assert.equal(scan2.senders[0].address, "bKash");
});

test("19. Inbox discovery handles denied permission, empty Inbox, missing addresses, and query failure cleanly", () => {
  const deniedScan = groupInboxRecordsBySender([], false);
  assert.equal(deniedScan.status, "permission_denied");
  const deniedFeedback = buildInboxScanFeedback(deniedScan, "denied", true);
  assert.equal(deniedFeedback.title, "READ_SMS permission not granted");
  assert.equal(deniedFeedback.showSettingsHint, true);

  const emptyScan = groupInboxRecordsBySender([], true);
  assert.equal(emptyScan.status, "empty_inbox");
  const emptyFeedback = buildInboxScanFeedback(emptyScan, "granted", true);
  assert.equal(
    emptyFeedback.title,
    "Permission granted but no Inbox messages found"
  );

  const missingAddrScan = groupInboxRecordsBySender(
    [
      { id: "1", address: "", body: "msg", date: 1000 },
      { id: "2", address: null, body: "msg", date: 2000 },
    ],
    true
  );
  assert.equal(missingAddrScan.status, "missing_addresses");
  assert.equal(missingAddrScan.totalRecords, 2);
  assert.equal(missingAddrScan.missingAddressCount, 2);
  const missingFeedback = buildInboxScanFeedback(missingAddrScan, "granted", true);
  assert.equal(
    missingFeedback.title,
    "SMS records found but sender addresses are missing"
  );

  const failedScan = groupInboxRecordsBySender(null, true);
  assert.equal(failedScan.status, "query_failed");
  const failedFeedback = buildInboxScanFeedback(failedScan, "granted", true);
  assert.equal(failedFeedback.title, "Inbox query failed");
});

