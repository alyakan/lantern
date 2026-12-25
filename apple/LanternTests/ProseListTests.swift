import SwiftUI
import Testing
import UIKit
import LanternDesign
import LanternView
@testable import Lantern

/// A marker wider than its column leaves its words no place to go, and UIKit then draws neither them nor anything after them.
@MainActor
@Suite("A list's numbers stop short of its words")
struct ProseListTests {
    @Test(arguments: [DynamicTypeSize.large, .xxxLarge, .accessibility3, .accessibility5])
    func everyNumberStopsShortOfItsWords(_ size: DynamicTypeSize) {
        let words = ProseStyle(theme: Theme.for(.light), size: size).prose(parseMarkdown("9. Build\n10. Test\n11. Ship"))
        let text = words.string as NSString
        var numbers = 0
        text.enumerateSubstrings(in: NSRange(location: 0, length: text.length), options: .byParagraphs) { line, range, _, _ in
            guard let parts = line?.components(separatedBy: "\t"), parts.count > 2 else { return }
            numbers += 1
            let marker = words.attributedSubstring(from: NSRange(location: range.location + 1, length: (parts[1] as NSString).length))
            // Past the column it may reach into the gap after it, but not to where the words start.
            let start = (words.attribute(.paragraphStyle, at: range.location, effectiveRange: nil) as? NSParagraphStyle)?.tabStops.last?.location ?? 0
            #expect(ceil(marker.size().width) < start, "\(parts[1]) at \(size)")
        }
        #expect(numbers == 3)
    }
}
