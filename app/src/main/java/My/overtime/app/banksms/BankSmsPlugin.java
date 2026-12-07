package My.overtime.app.banksms;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * TEMPORARY EXPERIMENTAL MODULE: Bank SMS
 * Isolated Capacitor plugin for transparent SMS permissions, background-thread Inbox sender discovery
 * via content://sms/inbox, selected-sender historical import, incoming SMS broadcast receiver,
 * and main-thread clipboard copy.
 * Zero cloud transmission, zero SMS/OTP persistence in native preferences/logs.
 */
@CapacitorPlugin(
    name = "BankSms",
    permissions = {
        @Permission(
            alias = "receiveSms",
            strings = { Manifest.permission.RECEIVE_SMS }
        ),
        @Permission(
            alias = "readSms",
            strings = { Manifest.permission.READ_SMS }
        )
    }
)
public class BankSmsPlugin extends Plugin {
    private static final String ALIAS_RECEIVE = "receiveSms";
    private static final String ALIAS_READ = "readSms";
    private static final Uri SMS_INBOX_URI = Uri.parse("content://sms/inbox");

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService ioExecutor = Executors.newSingleThreadExecutor();

    private BroadcastReceiver smsReceiver = null;
    private volatile boolean listening = false;
    private volatile String lastReceiveState = null;
    private volatile String lastReadState = null;

    private boolean isReceiveGranted() {
        return ContextCompat.checkSelfPermission(
            getContext().getApplicationContext(),
            Manifest.permission.RECEIVE_SMS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isReadGranted() {
        return ContextCompat.checkSelfPermission(
            getContext().getApplicationContext(),
            Manifest.permission.READ_SMS
        ) == PackageManager.PERMISSION_GRANTED;
    }

    private String resolveState(String alias, boolean grantedDirectly) {
        if (grantedDirectly) {
            return "granted";
        }
        PermissionState state = getPermissionState(alias);
        if (state == null) {
            return "prompt";
        }
        return state.toString();
    }

    private JSObject buildPermissionPayload() {
        String receiveState = resolveState(ALIAS_RECEIVE, isReceiveGranted());
        String readState = resolveState(ALIAS_READ, isReadGranted());
        if (!"granted".equals(receiveState) && listening) {
            unregisterSmsReceiver();
        }
        JSObject obj = new JSObject();
        obj.put("receiveSms", receiveState);
        obj.put("readSms", readState);
        obj.put("listening", listening);
        return obj;
    }

    @PluginMethod
    public void getPermissionStatus(PluginCall call) {
        call.resolve(buildPermissionPayload());
    }

    @PluginMethod
    public void requestSmsPermissions(PluginCall call) {
        boolean includeRead = Boolean.TRUE.equals(call.getBoolean("includeReadSms", true));
        if (!includeRead && isReceiveGranted()) {
            call.resolve(buildPermissionPayload());
            return;
        }
        if (includeRead && isReceiveGranted() && isReadGranted()) {
            call.resolve(buildPermissionPayload());
            return;
        }

        if (includeRead) {
            requestPermissionForAliases(
                new String[] { ALIAS_RECEIVE, ALIAS_READ },
                call,
                "smsPermissionsCallback"
            );
        } else {
            requestPermissionForAlias(ALIAS_RECEIVE, call, "smsPermissionsCallback");
        }
    }

    @PermissionCallback
    private void smsPermissionsCallback(PluginCall call) {
        JSObject payload = buildPermissionPayload();
        lastReceiveState = payload.getString("receiveSms");
        lastReadState = payload.getString("readSms");
        call.resolve(payload);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            Uri uri = Uri.fromParts("package", getContext().getPackageName(), null);
            intent.setData(uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Unable to open app settings.");
        }
    }

    /**
     * Queries content://sms/inbox on a background IO thread and returns unique grouped senders
     * with message counts, latest message timestamp, and explicit query diagnostics.
     * Never logs or returns full SMS bodies or OTPs.
     */
    @PluginMethod
    public void listSmsSenders(PluginCall call) {
        if (!isReadGranted()) {
            JSObject denied = new JSObject();
            denied.put("status", "permission_denied");
            denied.put("totalRecords", 0);
            denied.put("missingAddressCount", 0);
            denied.put("senders", new JSArray());
            call.resolve(denied);
            return;
        }

        Integer limitObj = call.getInt("limit", 1000);
        final int scanLimit = (limitObj != null && limitObj > 0 && limitObj <= 5000) ? limitObj : 1000;
        final ContentResolver resolver = getContext().getApplicationContext().getContentResolver();

        ioExecutor.execute(() -> {
            String[] projection = new String[] {
                Telephony.Sms._ID,
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE
            };

            Map<String, SenderAggregate> map = new HashMap<>();
            int totalRecords = 0;
            int missingAddressCount = 0;

            try (Cursor cursor = resolver.query(
                SMS_INBOX_URI,
                projection,
                null,
                null,
                Telephony.Sms.DATE + " DESC"
            )) {
                if (cursor == null) {
                    JSObject failed = new JSObject();
                    failed.put("status", "query_failed");
                    failed.put("totalRecords", 0);
                    failed.put("missingAddressCount", 0);
                    failed.put("senders", new JSArray());
                    call.resolve(failed);
                    return;
                }

                int addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS);
                int dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE);

                while (cursor.moveToNext() && totalRecords < scanLimit) {
                    totalRecords++;
                    String rawAddress = addrIdx >= 0 ? cursor.getString(addrIdx) : null;
                    if (rawAddress == null || rawAddress.trim().isEmpty()) {
                        missingAddressCount++;
                        continue;
                    }

                    String trimmed = rawAddress.trim();
                    long msgDate = dateIdx >= 0 ? cursor.getLong(dateIdx) : 0L;
                    String normKey = normalizeSenderKey(trimmed);
                    if (normKey.isEmpty()) {
                        missingAddressCount++;
                        continue;
                    }

                    SenderAggregate existing = map.get(normKey);
                    if (existing == null) {
                        map.put(normKey, new SenderAggregate(trimmed, msgDate, 1));
                    } else {
                        existing.count += 1;
                        if (msgDate > existing.lastSeenAt) {
                            existing.lastSeenAt = msgDate;
                        }
                    }
                }
            } catch (SecurityException se) {
                JSObject denied = new JSObject();
                denied.put("status", "permission_denied");
                denied.put("totalRecords", 0);
                denied.put("missingAddressCount", 0);
                denied.put("senders", new JSArray());
                call.resolve(denied);
                return;
            } catch (Exception e) {
                JSObject failed = new JSObject();
                failed.put("status", "query_failed");
                failed.put("totalRecords", 0);
                failed.put("missingAddressCount", 0);
                failed.put("senders", new JSArray());
                call.resolve(failed);
                return;
            }

            List<SenderAggregate> sortedList = new ArrayList<>(map.values());
            Collections.sort(sortedList, (a, b) -> Long.compare(b.lastSeenAt, a.lastSeenAt));

            JSArray sendersArray = new JSArray();
            for (SenderAggregate agg : sortedList) {
                JSObject row = new JSObject();
                row.put("address", agg.address);
                row.put("lastSeenAt", agg.lastSeenAt);
                row.put("messageCount", agg.count);
                sendersArray.put(row);
            }

            String status;
            if (totalRecords == 0) {
                status = "empty_inbox";
            } else if (sortedList.isEmpty()) {
                status = "missing_addresses";
            } else {
                status = "loaded";
            }

            JSObject result = new JSObject();
            result.put("status", status);
            result.put("totalRecords", totalRecords);
            result.put("missingAddressCount", missingAddressCount);
            result.put("senders", sendersArray);
            call.resolve(result);
        });
    }

    /**
     * Reads historical Inbox SMS on an IO background thread.
     * Supports automatic full-Inbox scanning (when senders is empty or omitted) as well as optional filtering.
     * Requires READ_SMS permission. Never persists or logs SMS bodies.
     */
    @PluginMethod
    public void readHistoricalSms(PluginCall call) {
        if (!isReadGranted()) {
            JSObject denied = new JSObject();
            denied.put("status", "permission_denied");
            denied.put("totalRecords", 0);
            denied.put("messages", new JSArray());
            call.resolve(denied);
            return;
        }

        JSArray requestedSenders = call.getArray("senders");
        final Set<String> allowedKeys = new HashSet<>();
        if (requestedSenders != null) {
            for (int i = 0; i < requestedSenders.length(); i++) {
                try {
                    String raw = requestedSenders.getString(i);
                    String norm = normalizeSenderKey(raw);
                    if (!norm.isEmpty()) {
                        allowedKeys.add(norm);
                    }
                } catch (Exception ignored) {
                    // Skip invalid entries
                }
            }
        }
        final boolean filterBySenders = !allowedKeys.isEmpty();

        Long sinceObj = call.getLong("sinceTimestamp", 0L);
        final long sinceTimestamp = sinceObj != null ? sinceObj : 0L;
        Integer maxObj = call.getInt("limit", 800);
        final int maxMatches = (maxObj != null && maxObj > 0 && maxObj <= 2500) ? maxObj : 800;
        final ContentResolver resolver = getContext().getApplicationContext().getContentResolver();

        ioExecutor.execute(() -> {
            String[] projection = new String[] {
                Telephony.Sms._ID,
                Telephony.Sms.ADDRESS,
                Telephony.Sms.BODY,
                Telephony.Sms.DATE
            };

            String selection = sinceTimestamp > 0 ? Telephony.Sms.DATE + " >= ?" : null;
            String[] selectionArgs = sinceTimestamp > 0 ? new String[] { String.valueOf(sinceTimestamp) } : null;

            JSArray messagesArray = new JSArray();
            int totalRecords = 0;
            try (Cursor cursor = resolver.query(
                SMS_INBOX_URI,
                projection,
                selection,
                selectionArgs,
                Telephony.Sms.DATE + " DESC"
            )) {
                if (cursor == null) {
                    JSObject failed = new JSObject();
                    failed.put("status", "query_failed");
                    failed.put("totalRecords", 0);
                    failed.put("messages", new JSArray());
                    call.resolve(failed);
                    return;
                }

                int addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS);
                int bodyIdx = cursor.getColumnIndex(Telephony.Sms.BODY);
                int dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE);

                int scanCap = Math.max(maxMatches * 2, 2000);
                while (cursor.moveToNext() && messagesArray.length() < maxMatches && totalRecords < scanCap) {
                    totalRecords++;
                    if (addrIdx < 0 || bodyIdx < 0) continue;

                    String sender = cursor.getString(addrIdx);
                    String body = cursor.getString(bodyIdx);
                    if (sender == null || body == null || sender.trim().isEmpty() || body.trim().isEmpty()) {
                        continue;
                    }

                    if (filterBySenders && !matchesAllowedSender(sender, allowedKeys)) {
                        continue;
                    }

                    long msgDate = dateIdx >= 0 ? cursor.getLong(dateIdx) : System.currentTimeMillis();

                    JSObject item = new JSObject();
                    item.put("sender", sender.trim());
                    item.put("body", body);
                    item.put("timestamp", msgDate);
                    messagesArray.put(item);
                }
            } catch (SecurityException se) {
                JSObject denied = new JSObject();
                denied.put("status", "permission_denied");
                denied.put("totalRecords", 0);
                denied.put("messages", new JSArray());
                call.resolve(denied);
                return;
            } catch (Exception e) {
                JSObject failed = new JSObject();
                failed.put("status", "query_failed");
                failed.put("totalRecords", 0);
                failed.put("messages", new JSArray());
                call.resolve(failed);
                return;
            }

            JSObject result = new JSObject();
            result.put("status", totalRecords == 0 ? "empty_inbox" : "loaded");
            result.put("totalRecords", totalRecords);
            result.put("messages", messagesArray);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void startListening(PluginCall call) {
        if (!isReceiveGranted()) {
            unregisterSmsReceiver();
            call.reject("RECEIVE_SMS permission is not granted.");
            return;
        }

        registerSmsReceiver();
        JSObject result = new JSObject();
        result.put("listening", listening);
        call.resolve(result);
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        unregisterSmsReceiver();
        JSObject result = new JSObject();
        result.put("listening", false);
        call.resolve(result);
    }

    /**
     * Copies text to Android system Clipboard on the Main UI Thread for Android 10+ reliability.
     */
    @PluginMethod
    public void copyToClipboard(PluginCall call) {
        final String text = call.getString("text");
        if (text == null || text.isEmpty()) {
            call.reject("Clipboard text is empty.");
            return;
        }
        final String label = call.getString("label", "Bank SMS");

        mainHandler.post(() -> {
            try {
                ClipboardManager clipboard =
                    (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard == null) {
                    call.reject("Clipboard service unavailable.");
                    return;
                }
                ClipData clip = ClipData.newPlainText(label, text);
                clipboard.setPrimaryClip(clip);

                JSObject result = new JSObject();
                result.put("copied", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject("Failed to write to clipboard.");
            }
        });
    }

    private synchronized void registerSmsReceiver() {
        if (smsReceiver != null) {
            listening = true;
            return;
        }

        final Context appContext = getContext().getApplicationContext();

        smsReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) {
                    return;
                }
                if (!isReceiveGranted()) {
                    unregisterSmsReceiver();
                    return;
                }

                SmsMessage[] messages = Telephony.Sms.Intents.getMessagesFromIntent(intent);
                if (messages == null || messages.length == 0) {
                    return;
                }

                StringBuilder fullBody = new StringBuilder();
                String sender = "";
                long timestamp = System.currentTimeMillis();

                for (SmsMessage part : messages) {
                    if (part == null) continue;
                    String partBody = part.getDisplayMessageBody();
                    if (partBody != null) {
                        fullBody.append(partBody);
                    }
                    if (sender.isEmpty()) {
                        String addr = part.getDisplayOriginatingAddress();
                        if (addr != null) sender = addr;
                    }
                    long msgTime = part.getTimestampMillis();
                    if (msgTime > 0) {
                        timestamp = msgTime;
                    }
                }

                String bodyText = fullBody.toString();
                if (bodyText.trim().isEmpty()) {
                    return;
                }

                final JSObject payload = new JSObject();
                payload.put("sender", sender.trim());
                payload.put("body", bodyText);
                payload.put("timestamp", timestamp);

                mainHandler.post(() -> notifyListeners("smsReceived", payload, true));
            }
        };

        IntentFilter filter = new IntentFilter(Telephony.Sms.Intents.SMS_RECEIVED_ACTION);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            appContext.registerReceiver(
                smsReceiver,
                filter,
                Manifest.permission.BROADCAST_SMS,
                mainHandler,
                Context.RECEIVER_EXPORTED
            );
        } else {
            appContext.registerReceiver(
                smsReceiver,
                filter,
                Manifest.permission.BROADCAST_SMS,
                mainHandler
            );
        }
        listening = true;
    }

    private synchronized void unregisterSmsReceiver() {
        if (smsReceiver != null) {
            try {
                getContext().getApplicationContext().unregisterReceiver(smsReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered
            }
            smsReceiver = null;
        }
        listening = false;
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        JSObject payload = buildPermissionPayload();
        String nextReceive = payload.getString("receiveSms");
        String nextRead = payload.getString("readSms");
        if (
            lastReceiveState == null ||
            !lastReceiveState.equals(nextReceive) ||
            lastReadState == null ||
            !lastReadState.equals(nextRead)
        ) {
            lastReceiveState = nextReceive;
            lastReadState = nextRead;
            mainHandler.post(() -> notifyListeners("permissionChanged", payload, false));
        }
    }

    @Override
    protected void handleOnDestroy() {
        unregisterSmsReceiver();
        ioExecutor.shutdownNow();
        super.handleOnDestroy();
    }

    private static String normalizeSenderKey(String raw) {
        if (raw == null) return "";
        String cleaned = raw.trim().toLowerCase(Locale.ROOT);
        String digitsOnly = cleaned.replaceAll("[^0-9]", "");
        // For phone numbers (>= 7 digits), compare using last 9 digits to align national/international formats
        if (digitsOnly.length() >= 7 && cleaned.matches("^[+0-9\\s\\-()]+$")) {
            return "num:" + (digitsOnly.length() > 9 ? digitsOnly.substring(digitsOnly.length() - 9) : digitsOnly);
        }
        return "txt:" + cleaned.replaceAll("\\s+", " ");
    }

    private static boolean matchesAllowedSender(String rawSender, Set<String> allowedKeys) {
        String key = normalizeSenderKey(rawSender);
        return !key.isEmpty() && allowedKeys.contains(key);
    }

    private String computeDigest(String input) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(input.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                hex.append(String.format("%02x", b));
            }
            return hex.toString();
        } catch (Exception e) {
            return String.valueOf(input.hashCode());
        }
    }

    private static class SenderAggregate {
        final String address;
        long lastSeenAt;
        int count;

        SenderAggregate(String address, long lastSeenAt, int count) {
            this.address = address;
            this.lastSeenAt = lastSeenAt;
            this.count = count;
        }
    }
}
