// Renders the Google Play store icon (512 x 512) and feature graphic (1024 x 500) into
// android/play-store, from the white logo and the landing page's photo and water texture.
// Usage: swift android/scripts/make-store-art.swift <repo root>
import AppKit

let root = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : ".")
func asset(_ path: String) -> NSImage { NSImage(contentsOf: root.appendingPathComponent(path))! }
let logo = asset("website/logo-icon.svg")
let hero = asset("website/hero.png")
let water = asset("website/water.png")
let navy = NSColor(red: 0x02 / 255, green: 0x33 / 255, blue: 0x5E / 255, alpha: 1)
let out = root.appendingPathComponent("android/play-store")
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)

// Always drawn with an alpha channel (AppKit can't draw into RGB-only bitmaps); the feature
// graphic is converted to JPEG afterwards, since Play wants it without one
func render(_ width: Int, _ height: Int, alpha: Bool, to name: String, draw: (CGSize) -> Void) {
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0
    )!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    NSGraphicsContext.current?.imageInterpolation = .high
    draw(CGSize(width: width, height: height))
    NSGraphicsContext.restoreGraphicsState()
    try! rep.representation(using: .png, properties: [:])!.write(to: out.appendingPathComponent(name))
    print("Wrote android/play-store/\(name)")
}

/// Draws an image to fill a rect, cropping the overflow (like CSS background-size: cover)
func cover(_ image: NSImage, in rect: NSRect, focusY: CGFloat = 0.5, alpha: CGFloat = 1) {
    let scale = max(rect.width / image.size.width, rect.height / image.size.height)
    let w = image.size.width * scale, h = image.size.height * scale
    let y = rect.minY - (h - rect.height) * (1 - focusY)
    image.draw(in: NSRect(x: rect.midX - w / 2, y: y, width: w, height: h), from: .zero, operation: .sourceOver, fraction: alpha)
}

// Store icon: full square (Google Play rounds the corners itself), as on the phone
render(512, 512, alpha: false, to: "icon-512.png") { size in
    navy.setFill()
    NSRect(origin: .zero, size: size).fill()
    let h = size.height * 0.62, w = h * logo.size.width / logo.size.height
    logo.draw(in: NSRect(x: (size.width - w) / 2, y: (size.height - h) / 2, width: w, height: h))
}

// Feature graphic: photo on the left fading into navy and water, logo and tagline on the right
render(1024, 500, alpha: false, to: "feature-graphic.png") { size in
    let full = NSRect(origin: .zero, size: size)
    navy.setFill()
    full.fill()
    cover(water, in: full, alpha: 0.55)

    // The photo, faded out toward the right
    let photoRect = NSRect(x: 0, y: 0, width: size.width * 0.46, height: size.height)
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.saveGState()
    let mask = CGContext(data: nil, width: Int(size.width), height: Int(size.height), bitsPerComponent: 8,
                         bytesPerRow: 0, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    let fade = CGGradient(colorsSpace: CGColorSpaceCreateDeviceGray(),
                          colors: [CGColor(gray: 1, alpha: 1), CGColor(gray: 1, alpha: 1), CGColor(gray: 0, alpha: 1)] as CFArray,
                          locations: [0, 0.62, 1])!
    mask.drawLinearGradient(fade, start: .zero, end: CGPoint(x: photoRect.maxX, y: 0), options: [.drawsAfterEndLocation])
    ctx.clip(to: full, mask: mask.makeImage()!)
    cover(hero, in: photoRect, focusY: 0.85)
    ctx.restoreGState()

    // Logo and tagline, centred in the right part
    let area = NSRect(x: size.width * 0.44, y: 0, width: size.width * 0.56, height: size.height)
    let logoH: CGFloat = 240, logoW = logoH * logo.size.width / logo.size.height
    let centered = NSMutableParagraphStyle()
    centered.alignment = .center
    let tagline = NSAttributedString(
        string: "A light and smooth app\nfor your freshest podcasts.",
        attributes: [
            .font: NSFont.systemFont(ofSize: 26, weight: .semibold),
            .foregroundColor: NSColor.white,
            .paragraphStyle: centered,
        ]
    )
    let tagSize = tagline.size()
    let gap: CGFloat = 22
    let blockH = logoH + gap + tagSize.height
    let top = (size.height + blockH) / 2
    logo.draw(in: NSRect(x: area.midX - logoW / 2, y: top - logoH, width: logoW, height: logoH))
    tagline.draw(in: NSRect(x: area.minX, y: top - logoH - gap - tagSize.height, width: area.width, height: tagSize.height))
}
