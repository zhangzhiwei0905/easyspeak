package xyz.amazingzz.easyspeak;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "NativeUpdater")
public class NativeUpdaterPlugin extends Plugin {
    private static final ExecutorService DOWNLOAD_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final int MAX_REDIRECTS = 5;

    private void emitProgress(int percent) {
        JSObject payload = new JSObject();
        payload.put("percent", percent);
        notifyListeners("downloadProgress", payload);
    }

    private HttpURLConnection openHttpsConnection(String urlString) throws IOException {
        String currentUrl = urlString;
        for (int hops = 0; hops < MAX_REDIRECTS; hops++) {
            if (!currentUrl.startsWith("https://")) {
                throw new IOException("仅允许 HTTPS 下载地址");
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(currentUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            int code = conn.getResponseCode();
            if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == 307
                    || code == 308) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new IOException("下载重定向地址为空");
                }
                currentUrl = new URL(new URL(currentUrl), location).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("下载失败，HTTP " + code);
            }
            return conn;
        }
        throw new IOException("下载重定向次数过多");
    }

    private static String toHex(byte[] digest) {
        StringBuilder sb = new StringBuilder(digest.length * 2);
        for (byte b : digest) {
            sb.append(String.format(Locale.US, "%02x", b & 0xff));
        }
        return sb.toString();
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        String url = call.getString("url", "").trim();
        if (!url.startsWith("https://")) {
            call.reject("APK 下载地址必须以 https:// 开头");
            return;
        }
        String expectedSha = call.getString("sha256", "").trim().toLowerCase(Locale.US);

        DOWNLOAD_EXECUTOR.execute(() -> {
            Context ctx = getContext();
            File updatesDir = new File(ctx.getCacheDir(), "updates");
            if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                call.reject("无法创建更新缓存目录");
                return;
            }
            File apkFile = new File(updatesDir, "easyspeak-update.apk");
            File tempFile = new File(updatesDir, "easyspeak-update.apk.part");

            HttpURLConnection conn = null;
            try {
                emitProgress(0);
                conn = openHttpsConnection(url);
                long totalBytes = conn.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tempFile)) {
                    byte[] buffer = new byte[16384];
                    long downloaded = 0;
                    int lastPercent = 0;
                    int read;
                    while ((read = in.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                        md.update(buffer, 0, read);
                        downloaded += read;
                        if (totalBytes > 0) {
                            int percent = (int) Math.min(99, (downloaded * 100L) / totalBytes);
                            if (percent >= lastPercent + 5) {
                                lastPercent = percent;
                                emitProgress(percent);
                            }
                        }
                    }
                    out.getFD().sync();
                }

                String actualSha = toHex(md.digest());
                if (!expectedSha.isEmpty() && !expectedSha.equals(actualSha)) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                    call.reject("安装包校验失败，请重试");
                    return;
                }

                if (apkFile.exists() && !apkFile.delete()) {
                    throw new IOException("无法清理旧安装包缓存");
                }
                if (!tempFile.renameTo(apkFile)) {
                    throw new IOException("写入安装包失败");
                }
                emitProgress(100);

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    Intent permIntent = new Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + ctx.getPackageName())
                    );
                    permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(permIntent);
                    JSObject result = new JSObject();
                    result.put("status", "permission_required");
                    call.resolve(result);
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                        ctx,
                        ctx.getPackageName() + ".fileprovider",
                        apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject result = new JSObject();
                result.put("status", "installing");
                call.resolve(result);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                tempFile.delete();
                call.reject(e.getMessage() != null ? e.getMessage() : "安装包下载失败");
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }
}
