import UIKit
import AVFoundation
import Capacitor

@objc(NativeAudioPlugin)
public class NativeAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    static var voiceCaptureActive = false
    static var playbackSessionActive = false
    static var didActivateVoiceSession = false
    static var voiceSessionConfigCount = 0

    private var routeChangeObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var mediaResetObserver: NSObjectProtocol?
    private var outputVolumeObservation: NSKeyValueObservation?

    public let identifier = "NativeAudioPlugin"
    public let jsName = "NativeAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setAmbientSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPlaybackSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVoiceSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getAudioRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getMuteState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getApnsEnvironment", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        super.load()
        let center = NotificationCenter.default
        routeChangeObserver = center.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            let route = self.currentRouteString()
            self.notifyListeners("audioRouteChanged", data: ["route": route])
            self.notifyListeners("audioSessionEvent", data: ["reason": "route_change", "route": route])
        }
        interruptionObserver = center.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let self else { return }
            let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            let type = rawType.flatMap(AVAudioSession.InterruptionType.init)
            if type == .ended && Self.voiceCaptureActive {
                let result = self.ensureVoiceSession(force: true)
                self.notifyListeners("audioSessionEvent", data: [
                    "reason": "interruption_ended",
                    "route": result.route,
                    "count": Self.voiceSessionConfigCount,
                ])
            } else if type == .began {
                self.notifyListeners("audioSessionEvent", data: [
                    "reason": "interruption_began",
                    "route": self.currentRouteString(),
                ])
            }
        }
        mediaResetObserver = center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            Self.didActivateVoiceSession = false
            if Self.voiceCaptureActive {
                let result = self.ensureVoiceSession(force: true)
                self.notifyListeners("audioSessionEvent", data: [
                    "reason": "media_services_reset",
                    "route": result.route,
                    "count": Self.voiceSessionConfigCount,
                ])
            } else {
                Self.playbackSessionActive = false
            }
        }
        outputVolumeObservation = AVAudioSession.sharedInstance().observe(\.outputVolume, options: [.new]) { [weak self] _, change in
            guard let self, let vol = change.newValue else { return }
            DispatchQueue.main.async {
                self.notifyListeners("mediaVolumeChanged", data: [
                    "outputVolume": Double(vol),
                    "mediaMuted": vol <= 0.001,
                ])
            }
        }
    }

    deinit {
        let center = NotificationCenter.default
        if let routeChangeObserver { center.removeObserver(routeChangeObserver) }
        if let interruptionObserver { center.removeObserver(interruptionObserver) }
        if let mediaResetObserver { center.removeObserver(mediaResetObserver) }
        outputVolumeObservation?.invalidate()
        outputVolumeObservation = nil
    }

    private func currentRouteString() -> String {
        let route = AVAudioSession.sharedInstance().currentRoute
        for output in route.outputs {
            switch output.portType {
            case .headphones, .usbAudio:
                return "wired_headset"
            case .bluetoothHFP:
                return "bluetooth_hfp"
            case .bluetoothA2DP, .bluetoothLE:
                return "bluetooth_a2dp"
            case .builtInReceiver:
                return "receiver"
            case .builtInSpeaker:
                return "speaker"
            default:
                continue
            }
        }
        return "unknown"
    }

    @discardableResult
    private func ensureVoiceSession(force: Bool = false) -> (configured: Bool, route: String) {
        let session = AVAudioSession.sharedInstance()
        let desiredOptions: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetooth]
        if Self.voiceCaptureActive
            && Self.didActivateVoiceSession
            && !force
            && session.category == .playAndRecord
            && session.mode == .voiceChat
            && session.categoryOptions.contains(.defaultToSpeaker)
            && session.categoryOptions.contains(.allowBluetooth)
            && !session.categoryOptions.contains(.allowBluetoothA2DP) {
            return (false, currentRouteString())
        }
        Self.voiceCaptureActive = true
        Self.playbackSessionActive = false
        do {
            try session.setCategory(
                .playAndRecord,
                mode: .voiceChat,
                options: desiredOptions
            )
            try session.setActive(true)
            Self.didActivateVoiceSession = true
            Self.voiceSessionConfigCount += 1
        } catch {
            try? session.setCategory(.playAndRecord, options: [.defaultToSpeaker, .allowBluetooth])
            try? session.setActive(true)
            Self.didActivateVoiceSession = true
            Self.voiceSessionConfigCount += 1
        }
        return (true, currentRouteString())
    }

    @objc func setPlaybackSession(_ call: CAPPluginCall) {
        let session = AVAudioSession.sharedInstance()
        if Self.voiceCaptureActive {
            let vol = session.outputVolume
            call.resolve([
                "configured": false,
                "outputVolume": Double(vol),
                "mediaMuted": vol <= 0.001,
                "route": currentRouteString(),
            ])
            return
        }
        Self.playbackSessionActive = true
        var configured = false
        if session.category != .playback || !session.categoryOptions.isEmpty || session.mode != .default {
            do {
                try session.setCategory(.playback, mode: .default, options: [])
                try session.setActive(true)
            } catch {
                try? session.setCategory(.playback, options: [])
                try? session.setActive(true)
            }
            configured = true
        } else {
            try? session.setActive(true)
        }
        let vol = session.outputVolume
        call.resolve([
            "configured": configured,
            "outputVolume": Double(vol),
            "mediaMuted": vol <= 0.001,
            "route": currentRouteString(),
        ])
    }

    @objc func setAmbientSession(_ call: CAPPluginCall) {
        let wasVoice = Self.voiceCaptureActive
        let notifyOthers = call.getBool("notifyOthers") ?? wasVoice
        Self.voiceCaptureActive = false
        Self.didActivateVoiceSession = false
        Self.playbackSessionActive = false
        let session = AVAudioSession.sharedInstance()
        if session.category != .ambient || !session.categoryOptions.contains(.mixWithOthers) {
            if notifyOthers {
                try? session.setActive(false, options: .notifyOthersOnDeactivation)
                try? session.setCategory(.ambient, options: [.mixWithOthers])
                try? session.setActive(true)
            } else {
                do {
                    try session.setCategory(.ambient, options: [.mixWithOthers])
                } catch {
                    try? session.setActive(false)
                    try? session.setCategory(.ambient, options: [.mixWithOthers])
                    try? session.setActive(true)
                }
            }
        }
        let vol = session.outputVolume
        call.resolve([
            "outputVolume": Double(vol),
            "mediaMuted": vol <= 0.001,
        ])
    }

    @objc func setVoiceSession(_ call: CAPPluginCall) {
        let result = ensureVoiceSession()
        call.resolve([
            "configured": result.configured,
            "count": Self.voiceSessionConfigCount,
            "route": result.route,
        ])
    }

    @objc func getAudioRoute(_ call: CAPPluginCall) {
        call.resolve([
            "route": currentRouteString(),
            "voiceSessionConfigCount": Self.voiceSessionConfigCount,
        ])
    }

    @objc func getMuteState(_ call: CAPPluginCall) {
        let vol = AVAudioSession.sharedInstance().outputVolume
        call.resolve([
            "muted": false,
            "outputVolume": Double(vol),
            "mediaMuted": vol <= 0.001,
        ])
    }

    @objc func openNotificationSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let targetUrlString: String
            if #available(iOS 16.0, *) {
                targetUrlString = UIApplication.openNotificationSettingsURLString
            } else {
                targetUrlString = UIApplication.openSettingsURLString
            }
            guard let url = URL(string: targetUrlString), UIApplication.shared.canOpenURL(url) else {
                call.resolve(["opened": false])
                return
            }
            UIApplication.shared.open(url, options: [:]) { opened in
                call.resolve(["opened": opened])
            }
        }
    }

    @objc func getApnsEnvironment(_ call: CAPPluginCall) {
        #if DEBUG
        call.resolve(["environment": "sandbox"])
        #else
        call.resolve(["environment": "production"])
        #endif
    }
}

class EasySpeakBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(NativeAudioPlugin())
        bridge?.registerPluginInstance(NativeMediaPlugin())
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = EasySpeakBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
