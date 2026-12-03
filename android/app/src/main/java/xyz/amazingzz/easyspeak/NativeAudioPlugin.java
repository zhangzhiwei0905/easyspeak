package xyz.amazingzz.easyspeak;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativeAudio")
public class NativeAudioPlugin extends Plugin {
    private BroadcastReceiver ringerReceiver;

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
    }

    @Override
    protected void handleOnDestroy() {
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
}
