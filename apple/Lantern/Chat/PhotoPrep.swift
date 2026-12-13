import LanternStore
import LanternView
import UIKit

/// A picked photo made ready to send: a JPEG whose longest side is at most `imageLongEdge` and that weighs at most
/// `imageBytes`, squeezed harder each time along `squeezeLadder` (as the React Native app's platformImages.ts did). Drawn anew,
/// which leaves out what the camera wrote into the file (where it was taken, say). Kept as a file in Caches so the chat can show
/// it while it goes. Nil when even the last step is too heavy.
nonisolated func preparePhoto(_ image: UIImage) -> PickedImage? {
    let pixels = CGSize(width: image.size.width * image.scale, height: image.size.height * image.scale)
    for step in squeezeLadder {
        let fit = fitLongEdge(width: pixels.width, height: pixels.height, max: step.edge)
        let size = fit.map { CGSize(width: $0.width, height: $0.height) } ?? pixels
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let drawn = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        guard let jpeg = drawn.jpegData(compressionQuality: step.quality), jpeg.count <= imageBytes else { continue }
        let id = "img-\(UUID().uuidString.prefix(8).lowercased())"
        let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("\(id).jpg")
        try? jpeg.write(to: file)
        return PickedImage(id: id, uri: file.absoluteString, data: jpeg.base64EncodedString(), mediaType: "image/jpeg",
                           width: Int(size.width), height: Int(size.height))
    }
    return nil
}
