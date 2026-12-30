import AppKit

let pageSize = NSSize(width: 900, height: 610)
let windowSize = NSSize(width: 660, height: 460)
let centerX = windowSize.width / 2
let iconRowY = pageSize.height - 335
let output = URL(fileURLWithPath: "background.pdf")
let markURL = URL(fileURLWithPath: "../../assets/openmo/mark.svg")
guard let mark = NSImage(contentsOf: markURL) else { fatalError("Missing \(markURL.path)") }

func centeredLabel(_ value: String, top: CGFloat, size: CGFloat, weight: NSFont.Weight, color: NSColor) {
    let label = NSAttributedString(string: value, attributes: [
        .font: NSFont.systemFont(ofSize: size, weight: weight),
        .foregroundColor: color,
        .kern: -size * 0.035,
    ])
    let extent = label.size()
    label.draw(at: NSPoint(x: centerX - extent.width / 2, y: pageSize.height - top - extent.height))
}

var mediaBox = CGRect(origin: .zero, size: pageSize)
guard let cg = CGContext(output as CFURL, mediaBox: &mediaBox, nil) else {
    fatalError("Cannot write \(output.path)")
}
cg.beginPDFPage(nil)
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(cgContext: cg, flipped: false)
NSColor.white.setFill()
mediaBox.fill()

let markSize: CGFloat = 84
mark.draw(in: NSRect(x: centerX - markSize / 2, y: pageSize.height - 48 - markSize, width: markSize, height: markSize))
centeredLabel("OpenMo", top: 145, size: 42, weight: .bold, color: NSColor(calibratedWhite: 0.08, alpha: 1))
centeredLabel("openmo.dev", top: 201, size: 17, weight: .medium, color: NSColor(calibratedWhite: 0.35, alpha: 1))

let arrow = NSBezierPath()
arrow.lineWidth = 5.5
arrow.lineCapStyle = .round
arrow.lineJoinStyle = .round
arrow.move(to: NSPoint(x: centerX - 30, y: iconRowY))
arrow.line(to: NSPoint(x: centerX + 30, y: iconRowY))
arrow.move(to: NSPoint(x: centerX + 12, y: iconRowY + 16))
arrow.line(to: NSPoint(x: centerX + 30, y: iconRowY))
arrow.line(to: NSPoint(x: centerX + 12, y: iconRowY - 16))
NSColor(calibratedWhite: 0.45, alpha: 1).setStroke()
arrow.stroke()

NSGraphicsContext.restoreGraphicsState()
cg.endPDFPage()
cg.closePDF()
print("wrote \(output.lastPathComponent)")
