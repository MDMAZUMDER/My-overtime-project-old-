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
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * TEMPORARY EXPERIMENTAL MODULE: Bank SMS
 * Isolated Capacitor plugin for transparent SMS permissions, sender listing,
 * selected-sender historical import, incoming SMS listening, and main-thread clipboard copy.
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

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private BroadcastReceiver smsReceiver = null;
    private volatile boolean listening = false;
    private volatile String lastReceiveState = null;
    private volatile String lastReadState = null;

    private boolean isReceiveGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECEIVE_SMS)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean isReadGranted() {
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_SMS)
            == PackageManager.PERMISSION_GRANTED;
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
     * Lists distinct SMS senders (address + message count + latest timestamp) from device Inbox.
     * Requires READ_SMS permission. Does NOT read or return SMS body contents.
     */
    @PluginMethod
    public void listSmsSenders(PluginCall call) {
        if (!isReadGranted()) {
            call.reject("READ_SMS permission is required to inspect SMS senders.");
            return;
        }

        Integer limitObj = call.getInt("limit", 400);
        int scanLimit = limitObj != null ? limitObj : 400;
        if (scanLimit <= 0 || scanLimit > 1000) {
            scanLimit = 400;
        }

        ContentResolver resolver = getContext().getApplicationContext().getContentResolver();
        String[] projection = new String[] {
            Telephony.Sms.ADDRESS,
            Telephony.Sms.DATE
        };

        Map<String, SenderAggregate> map = new HashMap<>();
        try (Cursor cursor = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            projection,
            null,
            null,
            Telephony.Sms.DATE + " DESC"
        )) {
            if (cursor != null) {
                int scanned = 0;
                int addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS);
                int dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE);

                while (cursor.moveToNext() && scanned < scanLimit) {
                    scanned++;
                    if (addrIdx < 0) continue;
                    String rawAddress = cursor.getString(addrIdx);
                    if (rawAddress == null) continue;
                    String trimmed = rawAddress.trim();
                    if (trimmed.isEmpty()) continue;

                    long msgDate = dateIdx >= 0 ? cursor.getLong(dateIdx) : 0L;
                    String normKey = normalizeSenderKey(trimmed);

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
            }
        } catch (SecurityException se) {
            call.reject("SMS read permission denied by Android.");
            return;
        } catch (Exception e) {
            call.reject("Unable to list SMS senders.");
            return;
        }

        JSArray sendersArray = new JSArray();
        for (SenderAggregate agg : map.values()) {
            JSObject row = new JSObject();
            row.put("address", agg.address);
            row.put("lastSeenAt", agg.lastSeenAt);
            row.put("messageCount", agg.count);
            sendersArray.put(row);
        }

        JSObject result = new JSObject();
        result.put("senders", sendersArray);
        call.resolve(result);
    }

    /**
     * Reads historical SMS strictly belonging to user-selected senders.
     * Requires READ_SMS permission. Returns matching SMS for local client-side parsing.
     */
    @PluginMethod
    public void readHistoricalSms(PluginCall call) {
        if (!isReadGranted()) {
            call.reject("READ_SMS permission is required for historical SMS import.");
            return;
        }

        JSArray requestedSenders = call.getArray("senders");
        if (requestedSenders == null || requestedSenders.length() == 0) {
            JSObject empty = new JSObject();
            empty.put("messages", new JSArray());
            call.resolve(empty);
            return;
        }

        Set<String> allowedKeys = new HashSet<>();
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

        if (allowedKeys.isEmpty()) {
            JSObject empty = new JSObject();
            empty.put("messages", new JSArray());
            call.resolve(empty);
            return;
        }

        Long sinceObj = call.getLong("sinceTimestamp", 0L);
        long sinceTimestamp = sinceObj != null ? sinceObj : 0L;
        Integer maxObj = call.getInt("limit", 250);
        int maxMatches = maxObj != null ? maxObj : 250;
        if (maxMatches <= 0 || maxMatches > 500) {
            maxMatches = 250;
        }

        ContentResolver resolver = getContext().getApplicationContext().getContentResolver();
        String[] projection = new String[] {
            Telephony.Sms._ID,
            Telephony.Sms.ADDRESS,
            Telephony.Sms.BODY,
            Telephony.Sms.DATE
        };

        String selection = sinceTimestamp > 0 ? Telephony.Sms.DATE + " >= ?" : null;
        String[] selectionArgs = sinceTimestamp > 0 ? new String[] { String.valueOf(sinceTimestamp) } : null;

        JSArray messagesArray = new JSArray();
        try (Cursor cursor = resolver.query(
            Telephony.Sms.Inbox.CONTENT_URI,
            projection,
            selection,
            selectionArgs,
            Telephony.Sms.DATE + " DESC"
        )) {
            if (cursor != null) {
                int idIdx = cursor.getColumnIndex(Telephony.Sms._ID);
                int addrIdx = cursor.getColumnIndex(Telephony.Sms.ADDRESS);
                int bodyIdx = cursor.getColumnIndex(Telephony.Sms.BODY);
                int dateIdx = cursor.getColumnIndex(Telephony.Sms.DATE);

                int scanned = 0;
                while (cursor.moveToNext() && messagesArray.length() < maxMatches && scanned < 2000) {
                    scanned++;
                    if (addrIdx < 0 || bodyIdx < 0) continue;

                    String sender = cursor.getString(addrIdx);
                    String body = cursor.getString(bodyIdx);
                    if (sender == null || body == null) continue;

                    if (!matchesAllowedSender(sender, allowedKeys)) {
                        continue;
                    }

                    long msgIdNum = idIdx >= 0 ? cursor.getLong(idIdx) : 0L;
                    long msgDate = dateIdx >= 0 ? cursor.getLong(dateIdx) : System.currentTimeMillis();

                    JSObject item = new JSObject();
                    item.put("sender", sender.trim());
                    item.put("body", body);
                    item.put("timestamp", msgDate);
                    item.put(
                        "messageId",
                        computeDigest("hist|" + msgIdNum + "|" + sender.trim() + "|" + msgDate + "|" + body)
                    );
                    messagesArray.put(item);
                }
            }
        } catch (SecurityException se) {
            call.reject("SMS read permission denied by Android.");
            return;
        } catch (Exception e) {
            call.reject("Failed to read historical SMS messages.");
            return;
        }

        JSObject result = new JSObject();
        result.put("messages", messagesArray);
        call.resolve(result);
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
                payload.put("sender", sender);
                payload.put("body", bodyText);
                payload.put("timestamp", timestamp);
                payload.put("messageId", computeDigest(sender + "|" + timestamp + "|" + bodyText));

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
