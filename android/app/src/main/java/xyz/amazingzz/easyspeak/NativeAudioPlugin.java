package xyz.amazingzz.easyspeak;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativeAudio")
public class NativeAudioPlugin extends Plugin {
    private BroadcastReceiver ringerReceiver;
    private AudioDeviceCallback audioDeviceCallback;

    private String currentAudioRoute() {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return "unknown";
        AudioDeviceInfo[] outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        for (AudioDeviceInfo dev : outputs) {
            int type = dev.getType();
            if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                || type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                return "wired_headset";
            }
            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO || type == 26) {
                return "bluetooth_hfp";
            }
            if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) {
                return "bluetooth_a2dp";
            }
            if (type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                return "receiver";
            }
            if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                return "speaker";
            }
        }
        return "unknown";
    }

    private JSObject currentRoutePayload() {
        JSObject data = new JSObject();
        data.put("route", currentAudioRoute());
        data.put("voiceSessionConfigCount", 0);
        return data;
    }

    private JSObject currentMutePayload() {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int mode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;
        boolean muted = mode != AudioManager.RINGER_MODE_NORMAL;
        JSObject data = new JSObject();
        data.put("muted", muted);
        data.put("ringerMode", mode);
        return data;
    }

    @Override
    public void load() {
        super.load();
        ringerReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                notifyListeners("muteStateChanged", currentMutePayload());
            }
        };
        IntentFilter filter = new IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION);
        ContextCompat.registerReceiver(
            getContext(),
            ringerReceiver,
            filter,
            ContextCompat.RECEIVER_NOT_EXPORTED
        );
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    notifyListeners("audioRouteChanged", currentRoutePayload());
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    notifyListeners("audioRouteChanged", currentRoutePayload());
                }
            };
            am.registerAudioDeviceCallback(audioDeviceCallback, new Handler(Looper.getMainLooper()));
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (audioDeviceCallback != null) {
            AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                try {
                    am.unregisterAudioDeviceCallback(audioDeviceCallback);
                } catch (IllegalArgumentException ignored) {
                }
            }
            audioDeviceCallback = null;
        }
        if (ringerReceiver != null) {
            try {
                getContext().unregisterReceiver(ringerReceiver);
            } catch (IllegalArgumentException ignored) {
            }
            ringerReceiver = null;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getMuteState(PluginCall call) {
        call.resolve(currentMutePayload());
    }

    @PluginMethod
    public void setAmbientSession(PluginCall call) {
        call.resolve();
    }

    @PluginMethod
    public void setVoiceSession(PluginCall call) {
        JSObject res = currentRoutePayload();
        res.put("configured", false);
        call.resolve(res);
    }

    @PluginMethod
    public void getAudioRoute(PluginCall call) {
        call.resolve(currentRoutePayload());
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Context ctx = getContext();
        boolean opened = false;
        try {
            Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            intent.putExtra(Settings.EXTRA_APP_PACKAGE, ctx.getPackageName());
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            opened = true;
        } catch (Exception firstErr) {
            try {
                Intent fallback = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", ctx.getPackageName(), null)
                );
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(fallback);
                opened = true;
            } catch (Exception ignored) {
            }
        }
        JSObject res = new JSObject();
        res.put("opened", opened);
        call.resolve(res);
    }
}
