import UIKit
import AVFoundation
import Capacitor

@objc(NativeAudioPlugin)
public class NativeAudioPlugin: CAPPlugin, CAPBridgedPlugin {
    static var voiceCaptureActive = false

    public let identifier = "NativeAudioPlugin"
    public let jsName = "NativeAudio"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setAmbientSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVoiceSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getMuteState", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openNotificationSettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getApnsEnvironment", returnType: CAPPluginReturnPromise),
    ]

    @objc func setAmbientSession(_ call: CAPPluginCall) {
        Self.voiceCaptureActive = false
        let session = AVAudioSession.sharedInstance()
        if session.category != .ambient || !session.categoryOptions.contains(.mixWithOthers) {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            try? session.setCategory(.ambient, options: [.mixWithOthers])
            try? session.setActive(true)
        }
        call.resolve()
    }

    @objc func setVoiceSession(_ call: CAPPluginCall) {
        Self.voiceCaptureActive = true
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(
                .playAndRecord,
                mode: .voiceChat,
                options: [.defaultToSpeaker, .allowBluetooth, .allowBluetoothA2DP]
            )
            try session.setActive(true)
        } catch {
            try? session.setCategory(.playAndRecord, options: [.defaultToSpeaker, .allowBluetooth])
            try? session.setActive(true)
        }
        call.resolve()
    }

    @objc func getMuteState(_ call: CAPPluginCall) {
        call.resolve(["muted": false])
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
