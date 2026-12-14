import SwiftUI

/// A coordinator's mark: a filled hub with three threads out to rings (the design's, drawn on a 14-point square).
struct HubMark: View {
    var size: CGFloat = 14
    var color: Color?
    @Environment(\.theme) private var theme

    var body: some View {
        let tint = color ?? theme.accent
        Canvas { ctx, canvas in
            let k = canvas.width / 14
            func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x * k, y: y * k) }
            func circle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> Path {
                Path(ellipseIn: CGRect(x: (x - r) * k, y: (y - r) * k, width: 2 * r * k, height: 2 * r * k))
            }
            var spokes = Path()
            spokes.move(to: p(7, 4.8)); spokes.addLine(to: p(7, 3.2))
            spokes.move(to: p(5.2, 8.3)); spokes.addLine(to: p(3.2, 9.9))
            spokes.move(to: p(8.8, 8.3)); spokes.addLine(to: p(10.8, 9.9))
            ctx.stroke(spokes, with: .color(tint), style: StrokeStyle(lineWidth: 1.2 * k, lineCap: .round))
            ctx.fill(circle(7, 7, 2.2), with: .color(tint))
            for (x, y) in [(7.0, 1.8), (2.0, 10.8), (12.0, 10.8)] {
                ctx.stroke(circle(x, y, 1.4), with: .color(tint), lineWidth: 1.2 * k)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
