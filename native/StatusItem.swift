import Foundation
import AppKit

struct StatusState {
    var recording = false, stopping = false, marker = false, compact = false
    var samples: Double = 0, rate: Double = 16000
    var sessionId = "", ready = false
    var fatalMessage = ""
    init(_ value: [String: Any] = [:]) {
        recording = value["recording"] as? Bool ?? false
        stopping = value["stopping"] as? Bool ?? false
        marker = value["markerEnabled"] as? Bool ?? false
        compact = value["compact"] as? Bool ?? false
        samples = max(0, ((value["samples"] as? NSNumber)?.doubleValue).flatMap { $0.isFinite ? $0 : nil } ?? 0)
        rate = max(1, ((value["sampleRate"] as? NSNumber)?.doubleValue).flatMap { $0.isFinite ? $0 : nil } ?? 16000)
        sessionId = value["sessionId"] as? String ?? ""
        ready = value["ready"] as? Bool ?? false
        fatalMessage = String((value["fatalMessage"] as? String ?? "").prefix(200))
    }
    var elapsed: String {
        let seconds = Int(min(samples / rate, 359999))
        return seconds >= 3600 ? String(format: "%d:%02d:%02d", seconds/3600, seconds/60%60, seconds%60) : String(format: "%02d:%02d", seconds/60, seconds%60)
    }
    func permits(_ action: String) -> Bool {
        switch action {
        case "marker": return recording && ready && !sessionId.isEmpty && !stopping && marker
        case "stop": return recording && ready && !sessionId.isEmpty && !stopping
        case "open": return true
        default: return false
        }
    }
}
struct PresentationState {
    private(set) var announcedReady=false
    mutating func eventType(visible:Bool) -> String {
        if !visible { return "visibility" }
        let type=announcedReady ? "anchor" : "ready";announcedReady=true;return type
    }
}
func validStatusRect(_ rect: CGRect, screens: [CGRect]) -> Bool {
    guard [rect.minX,rect.minY,rect.width,rect.height].allSatisfy({ $0.isFinite }), rect.width >= 8, rect.width <= 1000, rect.height >= 8, rect.height <= 200 else { return false }
    return screens.contains { $0.contains(rect) && rect.minY >= $0.maxY-80 }
}
func electronAnchor(_ rect: CGRect, primaryTop: CGFloat) -> [String:Double] {
    return ["x":Double(rect.minX),"y":Double(primaryTop-rect.maxY),"width":Double(rect.width),"height":Double(rect.height)]
}
func emit(_ value: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return }
    FileHandle.standardOutput.write(data); FileHandle.standardOutput.write(Data([10]))
}
// Pure tests intentionally exit before touching NSApplication, screens or the status bar.
if CommandLine.arguments.contains("--self-test") {
    let idle = StatusState()
    let active = StatusState(["recording":true,"ready":true,"sessionId":"test","samples":960000,"markerEnabled":true])
    let stopping = StatusState(["recording":true,"ready":true,"sessionId":"test","stopping":true,"markerEnabled":true])
    let checks: [String: Bool] = [
        "idle": !idle.permits("stop") && !idle.permits("marker"),
        "openIdle": idle.permits("open"),
        "openActive": active.permits("open") && stopping.permits("open"),
        "sampleClock": active.elapsed == "01:00",
        "hourClock": StatusState(["samples":57600000]).elapsed == "1:00:00",
        "noNegativeClock": StatusState(["samples":-10]).elapsed == "00:00",
        "actions": active.permits("marker") && active.permits("stop"),
        "stopping": !stopping.permits("stop") && !stopping.permits("marker"),
        "unknownRejected": !active.permits("pause"),
        "panelActions": ["image","live","choose-window","local-only","history","settings"].allSatisfy { !active.permits($0) },
        "sessionGuard": !StatusState(["recording":true,"ready":true,"markerEnabled":true]).permits("marker"),
        "readyGuard": !StatusState(["recording":true,"sessionId":"s","markerEnabled":true]).permits("marker"),
        "secondaryScreenCoordinates": electronAnchor(CGRect(x:-1400,y:900,width:219,height:24),primaryTop:900)["y"] == -24 && electronAnchor(CGRect(x:-1400,y:900,width:219,height:24),primaryTop:900)["x"] == -1400
    ]
    let screens=[CGRect(x:0,y:0,width:1512,height:982),CGRect(x:-515,y:982,width:2560,height:1080),CGRect(x:-2435,y:982,width:1920,height:1080)]
    let geometryChecks=[electronAnchor(CGRect(x:-2300,y:2038,width:219,height:24),primaryTop:982)["y"] == -1080,validStatusRect(CGRect(x:-2300,y:2038,width:219,height:24),screens:screens),!validStatusRect(.zero,screens:[CGRect(x:0,y:0,width:1440,height:900)]), !validStatusRect(CGRect(x:9000,y:0,width:24,height:24),screens:[CGRect(x:0,y:0,width:1440,height:900)]),validStatusRect(CGRect(x:-1400,y:876,width:219,height:24),screens:[CGRect(x:-1440,y:0,width:1440,height:900)])]
    var presentation=PresentationState()
    let visibilityEvents=[false,false,true,false,false,true].map { presentation.eventType(visible:$0) }
    let persistentRegistration=visibilityEvents == ["visibility","visibility","ready","visibility","visibility","anchor"]
    let passed = persistentRegistration && geometryChecks.allSatisfy { $0 } && checks.values.allSatisfy { $0 }; emit(["type":"self-test","passed":passed,"checks":checks,"persistentRegistration":persistentRegistration,"visibilityEvents":visibilityEvents,"geometryChecks":geometryChecks,"guiInitialized":false]); exit(passed ? 0 : 1)
}

// Active rendering uses explicit colors and paths, never NSButtonCell template tint.
let recordingCoral=NSColor(srgbRed:1,green:0.502,blue:0.471,alpha:1)
final class RecordingCapsuleBackdrop: NSView {
    var elapsed="00:00"
    override func hitTest(_ point: NSPoint) -> NSView? { return nil }
    override func draw(_ dirtyRect:NSRect) {
        let capsule=bounds.insetBy(dx:0.75,dy:0.75)
        let path=NSBezierPath(roundedRect:capsule,xRadius:capsule.height/2,yRadius:capsule.height/2)
        NSColor(srgbRed:0.075,green:0.125,blue:0.114,alpha:1).setFill();path.fill()
        NSColor(srgbRed:0.50,green:0.59,blue:0.56,alpha:1).setStroke();path.lineWidth=0.75;path.stroke()
        recordingCoral.setFill();NSBezierPath(ovalIn:NSRect(x:9,y:bounds.midY-3,width:6,height:6)).fill()
        let text=NSAttributedString(string:elapsed,attributes:[.font:NSFont.monospacedDigitSystemFont(ofSize:13,weight:.medium),.foregroundColor:NSColor.white])
        text.draw(at:NSPoint(x:21,y:bounds.midY-text.size().height/2))
        let dividerX=bounds.width-91
        NSColor(srgbRed:0.46,green:0.54,blue:0.51,alpha:1).setFill()
        NSRect(x:dividerX,y:5,width:0.75,height:max(0,bounds.height-10)).fill()
    }
}
final class RecordingActionButton: NSButton {
    var glyph="menu", alert=false
    override func draw(_ dirtyRect:NSRect) {
        NSGraphicsContext.saveGraphicsState();defer { NSGraphicsContext.restoreGraphicsState() }
        let c=NSPoint(x:bounds.midX,y:bounds.midY)
        let ink=(glyph == "stop" || alert) ? recordingCoral : NSColor.white
        ink.withAlphaComponent(isEnabled ? 1 : 0.40).setFill()
        ink.withAlphaComponent(isEnabled ? 1 : 0.40).setStroke()
        if isHighlighted { NSColor.white.withAlphaComponent(0.12).setFill();NSBezierPath(ovalIn:bounds.insetBy(dx:2,dy:2)).fill();ink.setFill() }
        switch glyph {
        case "marker":
            let path=NSBezierPath()
            for i in 0..<10 { let angle=Double.pi/2+Double(i)*Double.pi/5;let r:CGFloat=i%2 == 0 ? 7 : 3.2
                let point=NSPoint(x:c.x+CGFloat(cos(angle))*r,y:c.y+(isFlipped ? -1 : 1)*(CGFloat(sin(angle))*r-0.65))
                if i == 0 { path.move(to:point) } else { path.line(to:point) }
            }
            path.close();path.lineWidth=1.3;path.lineJoinStyle = .round;path.stroke()
        case "stop":
            NSColor(srgbRed:0.36,green:0.16,blue:0.16,alpha:1).setFill()
            let d=max(0,min(20,bounds.height-7));NSBezierPath(ovalIn:NSRect(x:c.x-d/2,y:c.y-d/2,width:d,height:d)).fill()
            ink.withAlphaComponent(isEnabled ? 1 : 0.40).setFill()
            NSBezierPath(roundedRect:NSRect(x:c.x-4,y:c.y-4,width:8,height:8),xRadius:1.2,yRadius:1.2).fill()
        default:
            if alert {
                NSBezierPath(roundedRect:NSRect(x:c.x-0.8,y:c.y-1,width:1.6,height:6),xRadius:0.8,yRadius:0.8).fill()
                NSBezierPath(ovalIn:NSRect(x:c.x-1,y:c.y-5,width:2,height:2)).fill()
            } else {
                for dx:CGFloat in [-5,0,5] { NSBezierPath(ovalIn:NSRect(x:c.x+dx-1.2,y:c.y-1.2,width:2.4,height:2.4)).fill() }
            }
        }
    }
}

final class StatusController: NSObject, NSApplicationDelegate {
    let assetsPath: String = { let args=CommandLine.arguments; guard let i=args.firstIndex(of:"--assets"), args.indices.contains(i+1) else { return "" }; return args[i+1] }()
    var item: NSStatusItem?, state = StatusState(), controls: [NSView] = []
    var screenObserver: NSObjectProtocol?
    var presentation=PresentationState(), shuttingDown=false
    var visibilityMonitor: DispatchSourceTimer?
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        guard item?.button != nil else { emit(["type":"unavailable","reason":"no-status-item-or-button","visible":false]);shutdown();return }
        emit(["type":"registered","visible":false])
        let monitor=DispatchSource.makeTimerSource(queue:.main)
        monitor.schedule(deadline:.now()+1,repeating:1)
        monitor.setEventHandler { [weak self] in self?.publishLayout() }
        visibilityMonitor=monitor;monitor.resume()
        screenObserver = NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object:nil, queue:.main) { [weak self] _ in self?.render() }
        render()
        DispatchQueue.global(qos:.utility).async { [weak self] in
            while let line = readLine() {
                guard line.utf8.count <= 16384, let data = line.data(using:.utf8), let value = (try? JSONSerialization.jsonObject(with:data)) as? [String:Any] else { continue }
                DispatchQueue.main.async { [weak self] in
                    if value["type"] as? String == "quit" { self?.shutdown() }
                    else if value["type"] as? String == "update" { self?.state = StatusState(value); self?.render() }
                }
            }
            DispatchQueue.main.async { self?.shutdown() }
        }
    }
    func anchor() -> [String:Double]? {
        guard let item, item.isVisible, let button=item.button, let window=button.window, window.isVisible else { return nil }
        let rect=window.convertToScreen(button.convert(button.bounds,to:nil))
        guard validStatusRect(rect,screens:NSScreen.screens.map { $0.frame }) else { return nil }
        return electronAnchor(rect,primaryTop:NSScreen.screens.first?.frame.maxY ?? 0)
    }
    // Public geometry only: no window titles, pixels, capture or application content.
    func geometryDiagnostics() -> [String:Any] {
        func raw(_ r:CGRect) -> [String:Double] { ["x":Double(r.origin.x),"y":Double(r.origin.y),"width":Double(r.width),"height":Double(r.height)] }
        var value:[String:Any]=["coordinateSpace":"AppKit-bottom-left", "screens":NSScreen.screens.map { raw($0.frame) }, "primaryTop":Double(NSScreen.screens.first?.frame.maxY ?? 0)]
        guard let item else { return value };value["statusLength"]=Double(item.length);value["itemVisible"]=item.isVisible
        guard let button=item.button else { return value };value["buttonFrame"]=raw(button.frame);value["buttonBounds"]=raw(button.bounds)
        let converted=button.convert(button.bounds,to:nil);value["buttonBoundsInWindow"]=raw(converted)
        guard let window=button.window else { return value };value["windowFrame"]=raw(window.frame);value["windowVisible"]=window.isVisible;value["windowNumber"]=window.windowNumber
        value["convertedScreenRect"]=raw(window.convertToScreen(converted))
        value["windowBaseOriginInScreen"]=raw(window.convertToScreen(CGRect(x:0,y:0,width:0,height:0)))
        if let screen=window.screen { value["windowScreenFrame"]=raw(screen.frame) }
        if let content=window.contentView { value["contentFrame"]=raw(content.frame);value["contentBounds"]=raw(content.bounds) }
        return value
    }
    func unavailableState() -> [String:Any] {
        var value:[String:Any]=["type":"visibility","visible":false,"reason":"hidden-or-offscreen","anchor":NSNull(),"geometry":geometryDiagnostics()]
        guard let item else { value["reason"]="no-status-item";return value }
        value["itemVisible"]=item.isVisible
        guard let button=item.button, let window=button.window else { value["reason"]="no-button-window";return value }
        value["windowVisible"]=window.isVisible
        let rect=window.convertToScreen(button.convert(button.bounds,to:nil)),top=NSScreen.screens.first?.frame.maxY ?? 0
        value["anchor"]=electronAnchor(rect,primaryTop:top)
        if let screen=window.screen { value["screen"]=electronAnchor(screen.frame,primaryTop:top) }
        if !item.isVisible { value["reason"]="status-item-not-visible" } else if !window.isVisible { value["reason"]="window-not-visible" }
        return value
    }
    func publishLayout() {
        guard !shuttingDown else { return }
        guard item?.button != nil else { emit(["type":"unavailable","visible":false,"reason":"no-status-item-or-button"]);shutdown();return }
        if let bounds=anchor() {
            let type=presentation.eventType(visible:true)
            let screenRect=item?.button?.window?.screen?.frame
            var event:[String:Any]=["type":type,"anchor":bounds,"visible":true,"geometry":geometryDiagnostics()]
            if let screenRect { event["screen"]=electronAnchor(screenRect,primaryTop:NSScreen.screens.first?.frame.maxY ?? 0) };emit(event)
            diagnosticHostRender() // Retry only after public geometry is valid; one-shot flag prevents repeats.
        } else {
            // Hidden Bar / menu overflow can move a registered item offscreen. Keep ownership.
            _=presentation.eventType(visible:false);emit(unavailableState())
        }
    }
    func dispatch(_ action: String) { if state.permits(action), let bounds=anchor() { emit(["type":"action","action":action,"sessionId":state.sessionId,"anchor":bounds]) } }
    @objc func invoke(_ sender: NSButton) { dispatch(sender.identifier?.rawValue ?? "") }
    @objc func open(_ sender: Any?) { dispatch("open") }
    func icon() -> NSImage? {
        let url = URL(fileURLWithPath:assetsPath).appendingPathComponent("memora-trayTemplate.png")
        let image = assetsPath.isEmpty ? nil : NSImage(contentsOf:url)
        image?.isTemplate=true; image?.size=NSSize(width:18,height:18); return image
    }
    // Explicit diagnostic only: renders this helper's button, never screen/window content.
    private var diagnosticHostRendered=false
    func diagnosticHostRender() {
        guard !diagnosticHostRendered, state.recording, anchor() != nil,
              let index=CommandLine.arguments.firstIndex(of:"--diagnostic-host-render"),
              CommandLine.arguments.indices.contains(index+1), let button=item?.button,
              let bitmap=button.bitmapImageRepForCachingDisplay(in:button.bounds) else { return }
        diagnosticHostRendered=true
        button.cacheDisplay(in:button.bounds,to:bitmap)
        guard let png=bitmap.representation(using:.png,properties:[:]) else { return }
        do {
            try png.write(to:URL(fileURLWithPath:CommandLine.arguments[index+1]),options:.atomic)
            emit(["type":"diagnostic-host-render","geometry":geometryDiagnostics(),"anchor":anchor() ?? [:]])
        } catch { emit(["type":"diagnostic-host-render-error","message":error.localizedDescription]) }
    }
    func addButton(_ title:String, action:String, x:CGFloat, width:CGFloat, label:String, enabled:Bool=true, red:Bool=false) {
        guard let host=item?.button else { return }
        let b=RecordingActionButton(frame:NSRect(x:x,y:0,width:width,height:host.bounds.height))
        b.glyph=action;b.alert=action == "open" && !state.fatalMessage.isEmpty
        b.title="";b.isBordered=false;b.target=self
        b.action=#selector(invoke(_:))
        b.identifier=NSUserInterfaceItemIdentifier(action);b.isEnabled=enabled
        b.toolTip=label;b.setAccessibilityLabel(label);host.addSubview(b);controls.append(b)
    }
    func render() {
        guard let item, let button=item.button else { return }
        // Send after AppKit has processed the new width, including idle-to-capsule transitions.
        defer { DispatchQueue.main.async { [weak self] in self?.publishLayout() } }
        for view in controls { view.removeFromSuperview() }; controls=[]; button.title="";button.image=nil;button.target=self;button.action=#selector(open(_:));button.imagePosition = .imageOnly;button.setAccessibilityLabel("Memora");button.wantsLayer=true;button.layer?.backgroundColor=nil;button.layer?.cornerRadius=6
        let screen=button.window?.screen ?? NSScreen.main
        // Public screen geometry is only a conservative heuristic; macOS exposes no free status-bar width.
        var narrow=(screen?.frame.width ?? 1440)<1100
        if #available(macOS 12.0, *), let screen, screen.safeAreaInsets.top>0, let right=screen.auxiliaryTopRightArea, right.width<260 { narrow=true }
        if !state.recording || state.compact || narrow {
            item.length=NSStatusItem.squareLength;button.image=icon();if button.image == nil { button.title="❞" }
            button.toolTip=state.recording ? "Memora · \(state.elapsed) · abrir painel" : "Memora"
            if state.recording { button.setAccessibilityLabel("Memora gravando \(state.elapsed). Abrir painel da gravação") }
            if !state.fatalMessage.isEmpty { item.length=38;button.imagePosition = .imageLeft;button.title="!";button.toolTip="Memora · "+state.fatalMessage;button.setAccessibilityLabel("Memora · erro · "+state.fatalMessage) }
            return
        }
        // Active-only drawing. Reuse item; sample-derived timer; OS owns actual height.
        let width:CGFloat=state.elapsed.count>5 ? 184 : 164
        item.length=width;button.toolTip=state.fatalMessage.isEmpty ? "Memora · gravação em andamento" : "Memora · "+state.fatalMessage
        button.setAccessibilityLabel("Memora gravando \(state.elapsed)")
        let backdrop=RecordingCapsuleBackdrop(frame:NSRect(x:0,y:0,width:width,height:button.bounds.height))
        backdrop.elapsed=state.elapsed;button.addSubview(backdrop);controls.append(backdrop)
        addButton("☆",action:"marker",x:width-87,width:26,label:"Marcar momento",enabled:state.permits("marker"))
        addButton("•••",action:"open",x:width-59,width:26,label:state.fatalMessage.isEmpty ? "Abrir painel da gravação" : "Abrir painel da gravação · erro: "+state.fatalMessage)
        addButton("■",action:"stop",x:width-31,width:26,label:state.stopping ? "Salvando gravação" : "Parar e salvar",enabled:state.permits("stop"),red:true)
    }
    func shutdown() {
        guard !shuttingDown else { return };shuttingDown=true
        visibilityMonitor?.cancel();visibilityMonitor=nil
        if let observer=screenObserver { NotificationCenter.default.removeObserver(observer);screenObserver=nil }
        if let item { NSStatusBar.system.removeStatusItem(item);self.item=nil }; NSApp.terminate(nil)
    }
}
let application=NSApplication.shared
let controller=StatusController();application.delegate=controller;application.run()
