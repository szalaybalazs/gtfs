// Draws the web and Android app icons from the iOS one (app/timetable/AppIcon.icon), so all three have the same light gloss.
// Needs Xcode (Icon Composer's ictool). Run from web/:  swift scripts/gen-app-icons.swift
import AppKit

let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).deletingLastPathComponent().path
let tool = "/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool"
let master = NSTemporaryDirectory() + "gone-icon.png"
let p = Process()
p.executableURL = URL(fileURLWithPath: tool)
p.arguments = ["\(root)/app/timetable/AppIcon.icon", "--export-image", "--output-file", master, "--platform", "iOS",
               "--rendition", "Default", "--width", "1024", "--height", "1024", "--scale", "1"]
p.standardOutput = FileHandle.nullDevice
try! p.run(); p.waitUntilExit()
let icon = NSImage(contentsOfFile: master)!

/// - art: the drawing's size within the canvas; corner: the white square's rounding (nil: white to the edges, the system cuts it)
func write(_ path: String, _ size: Int, art: CGFloat = 1, corner: CGFloat? = nil) {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current!.imageInterpolation = .high
    let s = CGFloat(size), all = NSRect(x: 0, y: 0, width: s, height: s)
    NSColor.white.setFill()
    if let corner { NSBezierPath(roundedRect: all, xRadius: corner * s, yRadius: corner * s).fill() } else { all.fill() }
    let a = s * art, box = NSRect(x: (s - a) / 2, y: (s - a) / 2, width: a, height: a)
    // Without the iOS square's own rim, which the other systems' shapes would cut across
    NSBezierPath(roundedRect: box.insetBy(dx: a * 0.03, dy: a * 0.03), xRadius: a * 0.2, yRadius: a * 0.2).addClip()
    icon.draw(in: box)
    NSGraphicsContext.current!.flushGraphics()
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(root)/\(path)"))
}
write("web/public/icon-192.png", 192, corner: 0.22)
write("web/public/icon-512.png", 512, corner: 0.22)
write("web/public/apple-touch-icon.png", 180)
write("web/public/icon-maskable-512.png", 512, art: 0.8)
write("mobile/assets/icon.png", 1024)
write("mobile/assets/android-icon-foreground.png", 432, art: 0.61)
