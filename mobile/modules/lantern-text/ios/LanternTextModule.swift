import ExpoModulesCore
import UIKit

/// A stretch of words in one style (see mobile/src/view/nativeText.ts, TextRun).
struct TextRun: Record {
  @Field var text: String = ""
  @Field var bold: Bool = false
  @Field var italic: Bool = false
  @Field var mono: Bool = false
  @Field var strike: Bool = false
  @Field var color: String? = nil
  @Field var background: String? = nil
  @Field var link: String? = nil
}

/// One paragraph: its words, its type, and how far in it sits (see TextParagraph).
struct TextParagraph: Record {
  @Field var runs: [TextRun] = []
  @Field var family: String? = nil
  @Field var size: Double = 17
  @Field var lineHeight: Double = 0
  @Field var color: String = "#000000"
  @Field var indent: Double = 0
  @Field var hanging: Double = 0
  @Field var spacingBefore: Double = 0
}

/// Claude's words in a UITextView: a finger selects any part of them, across paragraphs, and the system's menu copies, looks
/// up, translates and shares it, with a Quote that puts the picked words in the message box. The view says how tall its words
/// are (`onHeight`), since React Native can't measure a native view's text; a tapped link goes to JS (`onLink`).
public class LanternTextModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LanternText")

    View(LanternTextView.self) {
      Events("onHeight", "onLink", "onQuote")

      Prop("paragraphs") { (view: LanternTextView, paragraphs: [TextParagraph]) in
        view.paragraphs = paragraphs
      }
      Prop("linkColor") { (view: LanternTextView, color: String?) in
        view.linkColor = color
      }
      Prop("quotable") { (view: LanternTextView, quotable: Bool?) in
        view.quotable = quotable ?? false
      }
    }
  }
}

final class LanternTextView: ExpoView, UITextViewDelegate {
  let onHeight = EventDispatcher()
  let onLink = EventDispatcher()
  let onQuote = EventDispatcher()

  private let textView = UITextView()
  private var lastHeight: CGFloat = -1
  private var lastWidth: CGFloat = -1

  var paragraphs: [TextParagraph] = [] { didSet { redraw() } }
  var linkColor: String? { didSet { textView.linkTextAttributes = [.foregroundColor: UIColor(hex: linkColor) ?? tintColor as Any] } }
  var quotable = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = false
    textView.isEditable = false
    textView.isSelectable = true
    textView.isScrollEnabled = false
    textView.backgroundColor = .clear
    textView.textContainerInset = .zero
    textView.textContainer.lineFragmentPadding = 0
    textView.adjustsFontForContentSizeCategory = false
    textView.dataDetectorTypes = []
    textView.delegate = self
    addSubview(textView)
    NotificationCenter.default.addObserver(self, selector: #selector(sizeChanged), name: UIContentSizeCategory.didChangeNotification, object: nil)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    textView.frame = bounds
    report()
  }

  @objc private func sizeChanged() { redraw() }

  private func redraw() {
    textView.attributedText = Self.attributed(paragraphs)
    lastHeight = -1
    setNeedsLayout()
    report()
  }

  /// How tall the words are at this width, said once per change (setting the height lays the view out again, at the same size).
  private func report() {
    let width = bounds.width
    guard width > 0 else { return }
    let height = ceil(textView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    guard abs(height - lastHeight) > 0.5 || abs(width - lastWidth) > 0.5 else { return }
    lastHeight = height
    lastWidth = width
    onHeight(["height": height])
  }

  // MARK: Links and the menu

  @available(iOS 17.0, *)
  func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
    guard case let .link(url) = textItem.content else { return defaultAction }
    return UIAction { [weak self] _ in self?.onLink(["url": url.absoluteString]) }
  }

  func textView(_ textView: UITextView, shouldInteractWith URL: URL, in characterRange: NSRange, interaction: UITextItemInteraction) -> Bool {
    if interaction == .invokeDefaultAction { onLink(["url": URL.absoluteString]) }
    return false
  }

  func textView(_ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]) -> UIMenu? {
    guard quotable, range.length > 0, let text = textView.text, let picked = Range(range, in: text) else { return nil }
    let words = String(text[picked]).replacingOccurrences(of: "\t", with: " ")
    let quote = UIAction(title: "Quote", image: UIImage(systemName: "text.quote")) { [weak self] _ in
      self?.onQuote(["text": words])
      textView.selectedRange = NSRange(location: 0, length: 0)
    }
    return UIMenu(children: [quote] + suggestedActions)
  }

  // MARK: Drawing the words

  static func attributed(_ paragraphs: [TextParagraph]) -> NSAttributedString {
    let out = NSMutableAttributedString()
    for (i, p) in paragraphs.enumerated() {
      let style = NSMutableParagraphStyle()
      let size = UIFontMetrics.default.scaledValue(for: CGFloat(p.size))
      let lineHeight = p.lineHeight > 0 ? UIFontMetrics.default.scaledValue(for: CGFloat(p.lineHeight)) : 0
      if lineHeight > 0 {
        style.minimumLineHeight = lineHeight
        style.maximumLineHeight = lineHeight
      }
      style.firstLineHeadIndent = CGFloat(p.indent)
      style.headIndent = CGFloat(p.hanging)
      if p.hanging > p.indent { style.tabStops = [NSTextTab(textAlignment: .natural, location: CGFloat(p.hanging))] }
      style.paragraphSpacingBefore = i == 0 ? 0 : CGFloat(p.spacingBefore)
      let base = UIColor(hex: p.color) ?? .label
      let body = font(family: p.family, size: size, bold: false, italic: false)
      // Centre the words in a line taller than the font, as React Native's lineHeight does.
      let lift = lineHeight > 0 ? (lineHeight - body.lineHeight) / 4 : 0
      for run in p.runs {
        let f = run.mono ? font(family: "Menlo", size: size * 0.75, bold: run.bold, italic: run.italic) : font(family: p.family, size: size, bold: run.bold, italic: run.italic)
        var attrs: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: UIColor(hex: run.color) ?? base, .paragraphStyle: style, .baselineOffset: lift]
        if let bg = UIColor(hex: run.background) { attrs[.backgroundColor] = bg }
        if run.strike { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
        if let link = run.link, let url = URL(string: link) ?? URL(string: link.addingPercentEncoding(withAllowedCharacters: .urlFragmentAllowed) ?? "") {
          attrs[.link] = url
        }
        out.append(NSAttributedString(string: run.text, attributes: attrs))
      }
      if i < paragraphs.count - 1 { out.append(NSAttributedString(string: "\n", attributes: [.font: body, .paragraphStyle: style])) }
    }
    return out
  }

  static func font(family: String?, size: CGFloat, bold: Bool, italic: Bool) -> UIFont {
    let plain = family.flatMap { UIFont(name: $0, size: size) } ?? UIFont.systemFont(ofSize: size)
    var traits: UIFontDescriptor.SymbolicTraits = []
    if bold { traits.insert(.traitBold) }
    if italic { traits.insert(.traitItalic) }
    guard !traits.isEmpty, let d = plain.fontDescriptor.withSymbolicTraits(traits) else { return plain }
    return UIFont(descriptor: d, size: size)
  }
}

extension UIColor {
  /// "#rrggbb" or "#rrggbbaa"; nil for anything else.
  convenience init?(hex: String?) {
    guard var s = hex, s.hasPrefix("#") else { return nil }
    s.removeFirst()
    guard s.count == 6 || s.count == 8, let v = UInt64(s, radix: 16) else { return nil }
    let a = s.count == 8 ? CGFloat(v & 0xff) / 255 : 1
    let rgb = s.count == 8 ? v >> 8 : v
    self.init(red: CGFloat((rgb >> 16) & 0xff) / 255, green: CGFloat((rgb >> 8) & 0xff) / 255, blue: CGFloat(rgb & 0xff) / 255, alpha: a)
  }
}
