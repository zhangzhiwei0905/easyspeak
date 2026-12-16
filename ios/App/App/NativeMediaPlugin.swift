import Foundation
import UIKit
import Photos
import Capacitor

@objc(NativeMediaPlugin)
public class NativeMediaPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NativeMediaPlugin"
    public let jsName = "NativeMedia"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveImage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareImage", returnType: CAPPluginReturnPromise),
    ]

    private func decodeImageData(from call: CAPPluginCall) -> (Data, UIImage)? {
        guard let raw = call.getString("base64")?.trimmingCharacters(in: .whitespacesAndNewlines), !raw.isEmpty else {
            return nil
        }
        let cleaned: String
        if let commaRange = raw.range(of: "base64,") {
            cleaned = String(raw[commaRange.upperBound...])
        } else {
            cleaned = raw
        }
        guard let data = Data(base64Encoded: cleaned, options: .ignoreUnknownCharacters),
              let image = UIImage(data: data) else {
            return nil
        }
        return (data, image)
    }

    private func topPresenter() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive }
        let keyWindow = scenes.flatMap(\.windows).first(where: \.isKeyWindow) ?? scenes.first?.windows.first
        var root = keyWindow?.rootViewController
        while let presented = root?.presentedViewController {
            root = presented
        }
        return root
    }

    @objc func saveImage(_ call: CAPPluginCall) {
        guard let (_, image) = decodeImageData(from: call) else {
            call.resolve(["saved": false, "reason": "invalid_image"])
            return
        }

        let performSave = {
            PHPhotoLibrary.shared().performChanges({
                PHAssetChangeRequest.creationRequestForAsset(from: image)
            }) { success, _ in
                if success {
                    call.resolve(["saved": true, "reason": "saved"])
                } else {
                    call.resolve(["saved": false, "reason": "save_failed"])
                }
            }
        }

        let status = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        switch status {
        case .authorized, .limited:
            performSave()
        case .notDetermined:
            PHPhotoLibrary.requestAuthorization(for: .addOnly) { nextStatus in
                if nextStatus == .authorized || nextStatus == .limited {
                    performSave()
                } else {
                    call.resolve(["saved": false, "reason": "permission_denied"])
                }
            }
        default:
            call.resolve(["saved": false, "reason": "permission_denied"])
        }
    }

    @objc func shareImage(_ call: CAPPluginCall) {
        guard let (data, _) = decodeImageData(from: call) else {
            call.resolve(["shared": false, "reason": "invalid_image"])
            return
        }
        let rawName = call.getString("filename") ?? "easyspeak-recap.png"
        let safeName = (rawName as NSString).lastPathComponent
        let fileURL = FileManager.default.temporaryDirectory.appendingPathComponent(safeName.isEmpty ? "easyspeak-recap.png" : safeName)
        do {
            try data.write(to: fileURL, options: .atomic)
        } catch {
            call.resolve(["shared": false, "reason": "write_failed"])
            return
        }

        DispatchQueue.main.async {
            guard let presenter = self.topPresenter() else {
                call.resolve(["shared": false, "reason": "no_presenter"])
                return
            }
            let controller = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            if let popover = controller.popoverPresentationController {
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 1, height: 1)
                popover.permittedArrowDirections = []
            }
            controller.completionWithItemsHandler = { _, completed, _, activityError in
                if activityError != nil {
                    call.resolve(["shared": false, "reason": "share_failed"])
                } else if completed {
                    call.resolve(["shared": true, "reason": "shared"])
                } else {
                    call.resolve(["shared": false, "reason": "cancelled"])
                }
            }
            presenter.present(controller, animated: true)
        }
    }
}
