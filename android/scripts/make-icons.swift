// Renders the Android launcher icons from the site's logo sticker, matching the Mac icon
// (macos/scripts/make-icon.swift): the sticker on the site's navy. Writes, for each density,
// the adaptive icon's foreground plus legacy square and round icons for Android 7.
// Usage: swift android/scripts/make-icons.swift website/logo-sticker.svg android/app/src/main/res
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let logo = NSImage(contentsOfFile: args[1]) else {
    print("usage: make-icons.swift <logo.svg> <res dir>")
    exit(1)
}
let res = URL(fileURLWithPath: args[2])
let navyTop = NSColor(red: 0x0B / 255, green: 0x51 / 255, blue: 0x8D / 255, alpha: 1)
let navyBottom = NSColor(red: 0x02 / 255, green: 0x33 / 255, blue: 0x5E / 255, alpha: 1)

func png(_ pixels: Int, draw: (CGFloat) -> Void) -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    draw(CGFloat(pixels))
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

func drawLogo(in rect: NSRect, heightFraction: CGFloat) {
    let height = rect.height * heightFraction
    let width = height * logo.size.width / logo.size.height
    logo.draw(in: NSRect(x: rect.midX - width / 2, y: rect.midY - height / 2, width: width, height: height))
}

func legacy(_ pixels: Int, round: Bool) -> Data {
    png(pixels) { size in
        let inset = size * 0.04
        let tile = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
        let path = round ? NSBezierPath(ovalIn: tile) : NSBezierPath(roundedRect: tile, xRadius: tile.width * 0.2, yRadius: tile.width * 0.2)
        NSGradient(starting: navyTop, ending: navyBottom)!.draw(in: path, angle: -90)
        drawLogo(in: tile, heightFraction: round ? 0.7 : 0.8)
    }
}

// Adaptive icons are 108dp with only the middle ~66dp always visible, so the logo stays small
func foreground(_ pixels: Int) -> Data {
    png(pixels) { size in drawLogo(in: NSRect(x: 0, y: 0, width: size, height: size), heightFraction: 0.6) }
}

let densities: [(String, CGFloat)] = [("mdpi", 1), ("hdpi", 1.5), ("xhdpi", 2), ("xxhdpi", 3), ("xxxhdpi", 4)]
for (name, scale) in densities {
    let dir = res.appendingPathComponent("mipmap-\(name)")
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try! legacy(Int(48 * scale), round: false).write(to: dir.appendingPathComponent("ic_launcher.png"))
    try! legacy(Int(48 * scale), round: true).write(to: dir.appendingPathComponent("ic_launcher_round.png"))
    try! foreground(Int(108 * scale)).write(to: dir.appendingPathComponent("ic_launcher_foreground.png"))
}
print("Wrote launcher icons to \(res.path)")
