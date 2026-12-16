package xyz.amazingzz.easyspeak;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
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
import java.io.IOException;
import java.io.OutputStream;

@CapacitorPlugin(
    name = "NativeMedia",
    permissions = {
        @Permission(strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE }, alias = "storage")
    }
)
public class NativeMediaPlugin extends Plugin {

    private byte[] decodePng(PluginCall call) {
        String raw = call.getString("base64");
        if (raw == null || raw.trim().isEmpty()) {
            return null;
        }
        String cleaned = raw.trim();
        int idx = cleaned.indexOf("base64,");
        if (idx >= 0) {
            cleaned = cleaned.substring(idx + 7);
        }
        try {
            return Base64.decode(cleaned, Base64.DEFAULT);
        } catch (IllegalArgumentException exc) {
            return null;
        }
    }

    private String sanitizeFilename(String raw) {
        if (raw == null || raw.trim().isEmpty()) {
            return "easyspeak-recap.png";
        }
        String name = new File(raw).getName().replaceAll("[^A-Za-z0-9._-]", "_");
        if (name.isEmpty()) {
            return "easyspeak-recap.png";
        }
        return name.endsWith(".png") ? name : name + ".png";
    }

    private void resolveResult(PluginCall call, String key, boolean value, String reason) {
        JSObject result = new JSObject();
        result.put(key, value);
        result.put("reason", reason);
        call.resolve(result);
    }

    @PluginMethod
    public void saveImage(PluginCall call) {
        byte[] bytes = decodePng(call);
        if (bytes == null || bytes.length == 0) {
            resolveResult(call, "saved", false, "invalid_image");
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            saveViaMediaStore(call, bytes, sanitizeFilename(call.getString("filename")));
            return;
        }
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "handleStoragePermission");
            return;
        }
        saveLegacyPictures(call, bytes, sanitizeFilename(call.getString("filename")));
    }

    @PermissionCallback
    private void handleStoragePermission(PluginCall call) {
        if (getPermissionState("storage") != PermissionState.GRANTED) {
            resolveResult(call, "saved", false, "permission_denied");
            return;
        }
        byte[] bytes = decodePng(call);
        if (bytes == null || bytes.length == 0) {
            resolveResult(call, "saved", false, "invalid_image");
            return;
        }
        saveLegacyPictures(call, bytes, sanitizeFilename(call.getString("filename")));
    }

    private void saveViaMediaStore(PluginCall call, byte[] bytes, String filename) {
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Images.Media.DISPLAY_NAME, filename);
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png");
        values.put(MediaStore.Images.Media.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/EasySpeak");
        values.put(MediaStore.Images.Media.IS_PENDING, 1);

        Uri uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values);
        if (uri == null) {
            resolveResult(call, "saved", false, "save_failed");
            return;
        }
        try (OutputStream out = resolver.openOutputStream(uri)) {
            if (out == null) {
                resolver.delete(uri, null, null);
                resolveResult(call, "saved", false, "save_failed");
                return;
            }
            out.write(bytes);
            out.flush();
            ContentValues done = new ContentValues();
            done.put(MediaStore.Images.Media.IS_PENDING, 0);
            resolver.update(uri, done, null, null);
            resolveResult(call, "saved", true, "saved");
        } catch (IOException exc) {
            resolver.delete(uri, null, null);
            resolveResult(call, "saved", false, "save_failed");
        }
    }

    @SuppressWarnings("deprecation")
    private void saveLegacyPictures(PluginCall call, byte[] bytes, String filename) {
        File picturesDir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_PICTURES);
        File targetDir = new File(picturesDir, "EasySpeak");
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            resolveResult(call, "saved", false, "save_failed");
            return;
        }
        File outFile = new File(targetDir, filename);
        try (FileOutputStream fos = new FileOutputStream(outFile)) {
            fos.write(bytes);
            fos.flush();
            MediaScannerConnection.scanFile(getContext(), new String[]{ outFile.getAbsolutePath() }, new String[]{ "image/png" }, null);
            resolveResult(call, "saved", true, "saved");
        } catch (IOException exc) {
            resolveResult(call, "saved", false, "save_failed");
        }
    }

    @PluginMethod
    public void shareImage(PluginCall call) {
        byte[] bytes = decodePng(call);
        if (bytes == null || bytes.length == 0) {
            resolveResult(call, "shared", false, "invalid_image");
            return;
        }
        Context ctx = getContext();
        File shareDir = new File(ctx.getCacheDir(), "share");
        if (!shareDir.exists() && !shareDir.mkdirs()) {
            resolveResult(call, "shared", false, "write_failed");
            return;
        }
        File shareFile = new File(shareDir, sanitizeFilename(call.getString("filename")));
        try (FileOutputStream fos = new FileOutputStream(shareFile)) {
            fos.write(bytes);
            fos.flush();
        } catch (IOException exc) {
            resolveResult(call, "shared", false, "write_failed");
            return;
        }

        Uri contentUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", shareFile);
        Intent sendIntent = new Intent(Intent.ACTION_SEND);
        sendIntent.setType("image/png");
        sendIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
        sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        String title = call.getString("title", "分享今日复盘卡");
        Intent chooser = Intent.createChooser(sendIntent, title);
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(chooser);
            resolveResult(call, "shared", true, "shared");
        } catch (Exception exc) {
            resolveResult(call, "shared", false, "share_failed");
        }
    }
}
