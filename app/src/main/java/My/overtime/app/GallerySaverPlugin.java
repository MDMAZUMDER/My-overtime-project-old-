package My.overtime.app;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

@CapacitorPlugin(
    name = "GallerySaver",
    permissions = {
        @Permission(
            alias = "storage",
            strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }
        )
    }
)
public class GallerySaverPlugin extends Plugin {

    @PluginMethod
    public void saveImage(PluginCall call) {
        String base64Data = call.getString("base64Data");
        String fileName = call.getString("fileName");
        String album = call.getString("album", "My Overtime");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing image data");
            return;
        }

        if (fileName == null || fileName.isEmpty()) {
            fileName = "MyOvertime_" + System.currentTimeMillis() + ".jpg";
        }

        if (album == null || album.trim().isEmpty()) {
            album = "My Overtime";
        }

        // Android 10 (API 29) and higher write directly to MediaStore without storage permissions
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveViaMediaStore(call, base64Data, fileName, album);
            return;
        }

        // Android 9 and lower require WRITE_EXTERNAL_STORAGE permission
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermissionCallback");
            return;
        }

        saveLegacyPublicPictures(call, base64Data, fileName, album);
    }

    @PluginMethod
    public void saveVideo(PluginCall call) {
        String base64Data = call.getString("base64Data");
        String fileName = call.getString("fileName");
        String mimeType = call.getString("mimeType", "video/mp4");
        String album = call.getString("album", "My Overtime");

        if (base64Data == null || base64Data.isEmpty()) {
            call.reject("Missing video data");
            return;
        }

        if (fileName == null || fileName.isEmpty()) {
            fileName = "MyOvertime_" + System.currentTimeMillis() + ".mp4";
        }

        if (mimeType == null || mimeType.trim().isEmpty()) {
            mimeType = "video/mp4";
        }

        if (album == null || album.trim().isEmpty()) {
            album = "My Overtime";
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveVideoViaMediaStore(call, base64Data, fileName, mimeType, album);
            return;
        }

        if (getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storageVideoPermissionCallback");
            return;
        }

        saveLegacyPublicMovies(call, base64Data, fileName, mimeType, album);
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) {
            String base64Data = call.getString("base64Data");
            String fileName = call.getString("fileName", "MyOvertime_" + System.currentTimeMillis() + ".jpg");
            String album = call.getString("album", "My Overtime");
            saveLegacyPublicPictures(call, base64Data, fileName, album);
        } else {
            call.reject("Storage permission is required to save photos to the gallery.");
        }
    }

    @PermissionCallback
    private void storageVideoPermissionCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) {
            String base64Data = call.getString("base64Data");
            String fileName = call.getString("fileName", "MyOvertime_" + System.currentTimeMillis() + ".mp4");
            String mimeType = call.getString("mimeType", "video/mp4");
            String album = call.getString("album", "My Overtime");
            saveLegacyPublicMovies(call, base64Data, fileName, mimeType, album);
        } else {
            call.reject("Storage permission is required to save videos to the gallery.");
        }
    }

    private void saveViaMediaStore(PluginCall call, String base64Data, String fileName, String album) {
        try {
            byte[] imageBytes = decodeBase64(base64Data);
            ContentResolver resolver = getContext().getContentResolver();

            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + File.separator + album);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri collection = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) {
                call.reject("Failed to create MediaStore entry.");
                return;
            }

            try (OutputStream out = resolver.openOutputStream(itemUri)) {
                if (out == null) {
                    resolver.delete(itemUri, null, null);
                    call.reject("Failed to open gallery output stream.");
                    return;
                }
                out.write(imageBytes);
                out.flush();
            }

            ContentValues updateValues = new ContentValues();
            updateValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(itemUri, updateValues, null, null);

            JSObject result = new JSObject();
            result.put("uri", itemUri.toString());
            result.put("fileName", fileName);
            result.put("album", album);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to save photo to gallery: " + e.getMessage(), e);
        }
    }

    @SuppressWarnings("deprecation")
    private void saveLegacyPublicPictures(PluginCall call, String base64Data, String fileName, String album) {
        try {
            byte[] imageBytes = decodeBase64(base64Data);
            File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
            File albumDir = new File(picturesDir, album);
            if (!albumDir.exists() && !albumDir.mkdirs()) {
                call.reject("Unable to create Pictures directory.");
                return;
            }

            File outFile = new File(albumDir, fileName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(imageBytes);
                fos.flush();
            }

            MediaScannerConnection.scanFile(
                getContext(),
                new String[] { outFile.getAbsolutePath() },
                new String[] { "image/jpeg" },
                null
            );

            JSObject result = new JSObject();
            result.put("uri", Uri.fromFile(outFile).toString());
            result.put("fileName", fileName);
            result.put("album", album);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to save photo to gallery: " + e.getMessage(), e);
        }
    }

    private void saveVideoViaMediaStore(PluginCall call, String base64Data, String fileName, String mimeType, String album) {
        try {
            byte[] videoBytes = decodeBase64(base64Data);
            ContentResolver resolver = getContext().getContentResolver();

            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, fileName);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + File.separator + album);
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri collection = MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
            Uri itemUri = resolver.insert(collection, values);
            if (itemUri == null) {
                call.reject("Failed to create MediaStore video entry.");
                return;
            }

            try (OutputStream out = resolver.openOutputStream(itemUri)) {
                if (out == null) {
                    resolver.delete(itemUri, null, null);
                    call.reject("Failed to open gallery video output stream.");
                    return;
                }
                out.write(videoBytes);
                out.flush();
            }

            ContentValues updateValues = new ContentValues();
            updateValues.put(MediaStore.MediaColumns.IS_PENDING, 0);
            resolver.update(itemUri, updateValues, null, null);

            JSObject result = new JSObject();
            result.put("uri", itemUri.toString());
            result.put("fileName", fileName);
            result.put("album", album);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to save video to gallery: " + e.getMessage(), e);
        }
    }

    @SuppressWarnings("deprecation")
    private void saveLegacyPublicMovies(PluginCall call, String base64Data, String fileName, String mimeType, String album) {
        try {
            byte[] videoBytes = decodeBase64(base64Data);
            File moviesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MOVIES);
            File albumDir = new File(moviesDir, album);
            if (!albumDir.exists() && !albumDir.mkdirs()) {
                call.reject("Unable to create Movies directory.");
                return;
            }

            File outFile = new File(albumDir, fileName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(videoBytes);
                fos.flush();
            }

            MediaScannerConnection.scanFile(
                getContext(),
                new String[] { outFile.getAbsolutePath() },
                new String[] { mimeType },
                null
            );

            JSObject result = new JSObject();
            result.put("uri", Uri.fromFile(outFile).toString());
            result.put("fileName", fileName);
            result.put("album", album);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Failed to save video to gallery: " + e.getMessage(), e);
        }
    }

    private byte[] decodeBase64(String base64Data) {
        int commaIndex = base64Data.indexOf(",");
        String raw = commaIndex >= 0 ? base64Data.substring(commaIndex + 1) : base64Data;
        return Base64.decode(raw, Base64.DEFAULT);
    }
}
