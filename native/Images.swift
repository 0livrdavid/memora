import Foundation
import AppKit
import ScreenCaptureKit
import ImageIO
import CoreVideo
import UniformTypeIdentifiers
func send(_ id: Any, _ result: [String: Any] = [:], error: String? = nil) {
    var output: [String: Any] = ["id": id]
    if let error { output["error"] = error } else { output["result"] = result }
    if let data = try? JSONSerialization.data(withJSONObject: output) { FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10])) }
}
@available(macOS 15.2, *)
final class WindowImages: NSObject, SCContentSharingPickerObserver {
    var filter: SCContentFilter?, token = "", pending: Any?
    var observing = false
    func choose(_ id: Any) {
        guard pending == nil else { send(id, error: "Escolha de janela em andamento."); return }
        pending = id
        let picker = SCContentSharingPicker.shared
        var config = SCContentSharingPickerConfiguration()
        config.allowedPickerModes = [.singleWindow]
        config.excludedBundleIDs = ["local.sonora.memora", "local.sonora.images"]
        config.allowsChangingSelectedContent = false
        picker.defaultConfiguration = config; if !observing { picker.add(self); observing = true }; picker.isActive = true
        picker.present(using: .window)
    }
    func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) { if let id = pending { pending = nil; send(id, ["cancelled": true]) } }
    func contentSharingPickerStartDidFailWithError(_ error: Error) { if let id = pending { pending = nil; send(id, error: "Não foi possível escolher a janela. Verifique a autorização de captura de tela no macOS. \(error.localizedDescription)") } }
    func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) {
        guard let id = pending else { self.filter = nil; token = ""; return }; pending = nil
        guard filter.style == .window, filter.includedWindows.count == 1, let window = filter.includedWindows.first else { send(id, error: "Escolha somente uma janela. A tela inteira não será capturada."); return }
        self.filter = filter; token = UUID().uuidString
        send(id, ["token": token, "title": window.title ?? "Janela escolhida", "app": window.owningApplication?.applicationName ?? "Aplicativo", "windowID": window.windowID])
    }
    func capture(_ id: Any, token requested: String) {
        guard let filter, !token.isEmpty, requested == token, filter.style == .window, filter.includedWindows.count == 1 else { send(id, error: "Escolha novamente uma janela. Nenhuma tela inteira será usada."); return }
        let width = Int((filter.contentRect.width * CGFloat(filter.pointPixelScale)).rounded()), height = Int((filter.contentRect.height * CGFloat(filter.pointPixelScale)).rounded())
        guard width > 0, height > 0, width <= 12000, height <= 12000, width * height <= 40000000 else { send(id, error: "Janela grande demais. Reduza seu tamanho e escolha novamente."); return }
        let config = SCStreamConfiguration(); config.width = width; config.height = height; config.showsCursor = false; config.pixelFormat = kCVPixelFormatType_32BGRA; config.colorSpaceName = CGColorSpace.sRGB
        // A single-frame API only. No SCStream is created, started, or recorded.
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: config) { image, error in
            guard let image, error == nil else { send(id, error: "A janela não está disponível ou a captura não foi autorizada. Escolha novamente; não haverá fallback para outra janela."); return }
            let data = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil) else { send(id, error: "Falha ao preparar PNG."); return }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination), data.length <= 20 * 1024 * 1024 else { send(id, error: "Imagem excedeu 20 MB. Reduza a janela; a imagem não foi salva."); return }
            let formatter = ISO8601DateFormatter(); formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            send(id, ["png": (data as Data).base64EncodedString(), "width": image.width, "height": image.height, "capturedAt": formatter.string(from: Date()), "token": requested])
        }
    }
}
guard #available(macOS 15.2, *) else { send(0, error: "Captura de janela requer macOS 15.2 ou superior."); exit(1) }
let app = NSApplication.shared; app.setActivationPolicy(.accessory)
let images = WindowImages()
DispatchQueue.global().async {
    while let line = readLine() {
        guard line.utf8.count < 10000, let data = line.data(using: .utf8), let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
        DispatchQueue.main.async {
            let id = command["id"] ?? 0
            switch command["command"] as? String {
            case "choose": images.choose(id)
            case "capture": images.capture(id, token: command["uid"] as? String ?? "")
            default: send(id, error: "Comando de imagem inválido.")
            }
        }
    }
    DispatchQueue.main.async { NSApplication.shared.terminate(nil) }
}
app.run()
