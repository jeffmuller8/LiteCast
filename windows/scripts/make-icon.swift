// Renders windows/AppIcon.ico from the white logo (website/logo-icon.svg) on a navy rounded
// square, matching the Mac and Android icons, at the sizes Windows uses.
// Usage: swift windows/scripts/make-icon.swift website/logo-icon.svg windows/AppIcon.ico
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let logo = NSImage(contentsOfFile: args[1]) else {
    print("usage: make-icon.swift <logo.svg> <out.ico>")
    exit(1)
}

func render(_ pixels: Int) -> Data {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let size = CGFloat(pixels)
    let inset = size * 0.03
    let tile = NSRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
    NSColor(red: 0x02 / 255, green: 0x33 / 255, blue: 0x5E / 255, alpha: 1).setFill() // the site's navy
    NSBezierPath(roundedRect: tile, xRadius: tile.width * 0.2, yRadius: tile.width * 0.2).fill()
    // Small sizes get a bigger logo so "Cast" stays readable
    let logoHeight = tile.height * (pixels <= 32 ? 0.8 : 0.66)
    let logoWidth = logoHeight * logo.size.width / logo.size.height
    logo.draw(in: NSRect(x: tile.midX - logoWidth / 2, y: tile.midY - logoHeight / 2, width: logoWidth, height: logoHeight))
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

// An .ico holding PNG images (Windows Vista and later read these)
let sizes = [16, 24, 32, 48, 64, 128, 256]
let images = sizes.map(render)
var ico = Data()
func le16(_ v: Int) { var x = UInt16(v).littleEndian; ico.append(Data(bytes: &x, count: 2)) }
func le32(_ v: Int) { var x = UInt32(v).littleEndian; ico.append(Data(bytes: &x, count: 4)) }
le16(0); le16(1); le16(sizes.count)
var offset = 6 + 16 * sizes.count
for (size, png) in zip(sizes, images) {
    ico.append(UInt8(size == 256 ? 0 : size)); ico.append(UInt8(size == 256 ? 0 : size))
    ico.append(0); ico.append(0)
    le16(1); le16(32); le32(png.count); le32(offset)
    offset += png.count
}
images.forEach { ico.append($0) }
try! ico.write(to: URL(fileURLWithPath: args[2]))
print("Wrote \(args[2])")
