package xyz.amazingzz.easyspeak;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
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
    private AudioFocusRequest playbackFocusRequest;
    private AudioFocusRequest voiceFocusRequest;
    private boolean hasPlaybackFocus = false;
    private boolean voiceSessionActive = false;
    private int voiceSessionConfigCount = 0;
    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS
            || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            hasPlaybackFocus = false;
        }
    };
    private final AudioManager.OnAudioFocusChangeListener voiceFocusChangeListener = focusChange -> {};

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
        data.put("voiceSessionConfigCount", voiceSessionConfigCount);
        data.put("voiceAecSupported", true);
        return data;
    }

    private boolean isHeadsetRoute(String route) {
        return "wired_headset".equals(route) || "bluetooth_hfp".equals(route);
    }

    @SuppressWarnings("deprecation")
    private void applyAndroidVoiceRouting(AudioManager am) {
        if (am == null) return;
        boolean preferSpeaker = !isHeadsetRoute(currentAudioRoute());
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (preferSpeaker) {
                    for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                        if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            am.setCommunicationDevice(dev);
                            return;
                        }
                    }
                } else {
                    am.clearCommunicationDevice();
                }
            } else {
                am.setSpeakerphoneOn(preferSpeaker);
            }
        } catch (RuntimeException ignored) {
        }
    }

    @SuppressWarnings("deprecation")
    private void requestVoiceAudioFocus(AudioManager am) {
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (voiceFocusRequest == null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                voiceFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(voiceFocusChangeListener)
                    .build();
            }
            am.requestAudioFocus(voiceFocusRequest);
        } else {
            am.requestAudioFocus(
                voiceFocusChangeListener,
                AudioManager.STREAM_VOICE_CALL,
                AudioManager.AUDIOFOCUS_GAIN
            );
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonVoiceAudioFocus(AudioManager am) {
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (voiceFocusRequest != null) {
                am.abandonAudioFocusRequest(voiceFocusRequest);
            }
        } else {
            am.abandonAudioFocus(voiceFocusChangeListener);
        }
    }

    @SuppressWarnings("deprecation")
    private void restoreAndroidAmbientSession() {
        if (!voiceSessionActive) return;
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    am.clearCommunicationDevice();
                } else {
                    am.setSpeakerphoneOn(false);
                }
                am.setMode(AudioManager.MODE_NORMAL);
                abandonVoiceAudioFocus(am);
            } catch (RuntimeException ignored) {
            }
        }
        voiceSessionActive = false;
    }

    private JSObject currentMutePayload() {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        int mode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;
        boolean muted = mode != AudioManager.RINGER_MODE_NORMAL;
        int mediaVolume = am != null ? am.getStreamVolume(AudioManager.STREAM_MUSIC) : 0;
        int mediaMaxVolume = am != null ? am.getStreamMaxVolume(AudioManager.STREAM_MUSIC) : 0;
        double outputVolume = mediaMaxVolume > 0 ? ((double) mediaVolume / (double) mediaMaxVolume) : 1.0;
        boolean mediaMuted = am != null && mediaVolume <= 0;
        JSObject data = new JSObject();
        data.put("muted", muted);
        data.put("ringerMode", mode);
        data.put("mediaVolume", mediaVolume);
        data.put("mediaMaxVolume", mediaMaxVolume);
        data.put("outputVolume", outputVolume);
        data.put("mediaMuted", mediaMuted);
        return data;
    }

    @SuppressWarnings("deprecation")
    private boolean requestPlaybackAudioFocus(AudioManager am) {
        if (am == null || hasPlaybackFocus) return false;
        int result;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (playbackFocusRequest == null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                playbackFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusChangeListener)
                    .build();
            }
            result = am.requestAudioFocus(playbackFocusRequest);
        } else {
            result = am.requestAudioFocus(
                focusChangeListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN
            );
        }
        hasPlaybackFocus = (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
        return hasPlaybackFocus;
    }

    @SuppressWarnings("deprecation")
    private void abandonPlaybackAudioFocus() {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                if (playbackFocusRequest != null) {
                    am.abandonAudioFocusRequest(playbackFocusRequest);
                }
            } else {
                am.abandonAudioFocus(focusChangeListener);
            }
        }
        hasPlaybackFocus = false;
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
        final AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    if (voiceSessionActive) {
                        applyAndroidVoiceRouting(am);
                    }
                    notifyListeners("audioRouteChanged", currentRoutePayload());
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    if (voiceSessionActive) {
                        applyAndroidVoiceRouting(am);
                    }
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
        restoreAndroidAmbientSession();
        abandonPlaybackAudioFocus();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getMuteState(PluginCall call) {
        call.resolve(currentMutePayload());
    }

    @PluginMethod
    public void setAmbientSession(PluginCall call) {
        restoreAndroidAmbientSession();
        call.resolve(currentMutePayload());
    }

    @PluginMethod
    public void setPlaybackSession(PluginCall call) {
        restoreAndroidAmbientSession();
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        boolean configured = requestPlaybackAudioFocus(am);
        JSObject data = currentMutePayload();
        data.put("configured", configured);
        data.put("route", currentAudioRoute());
        call.resolve(data);
    }

    @PluginMethod
    public void setVoiceSession(PluginCall call) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am == null) {
            JSObject res = currentRoutePayload();
            res.put("configured", false);
            call.resolve(res);
            return;
        }
        abandonPlaybackAudioFocus();
        requestVoiceAudioFocus(am);
        boolean configured = true;
        try {
            am.setMode(AudioManager.MODE_IN_COMMUNICATION);
        } catch (RuntimeException ignored) {
            configured = false;
        }
        if (configured) {
            applyAndroidVoiceRouting(am);
            if (!voiceSessionActive) {
                voiceSessionActive = true;
                voiceSessionConfigCount += 1;
            }
        }
        JSObject res = new JSObject();
        res.put("configured", configured);
        res.put("count", voiceSessionConfigCount);
        res.put("route", currentAudioRoute());
        res.put("voiceAecSupported", true);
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
