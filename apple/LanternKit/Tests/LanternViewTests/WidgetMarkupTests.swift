import Testing
@testable import LanternView

/// Two attributes are taken out of a view's markup before it is read: one takes the keyboard, the other makes a shadow root
/// whose links can't be seen. Only as attributes: the words themselves are the view's to say.
@Suite("A view's markup")
struct WidgetMarkupTests {
    @Test(arguments: [
        (#"<input autofocus>"#, #"<input data-no-autofocus>"#),
        (#"<INPUT AutoFocus="">"#, #"<INPUT data-no-autofocus="">"#),
        (#"<input/autofocus>"#, #"<input/data-no-autofocus>"#),
        (#"<input title=">" autofocus>"#, #"<input title=">" data-no-autofocus>"#),
        (#"<input a=b"c autofocus>"#, #"<input a=b"c data-no-autofocus>"#),
        (#"<input value='x'autofocus>"#, #"<input value='x'data-no-autofocus>"#),
        (#"<input autofocus = 1>"#, #"<input data-no-autofocus = 1>"#),
        ("<input\nautofocus\n>", "<input\ndata-no-autofocus\n>"),
        (#"<!-- a > b --><input autofocus>"#, #"<!-- a > b --><input data-no-autofocus>"#),
        // What a script holds can look like a tag that never closes; the real one after it is still found.
        (#"<script>if (i<n && s === '"') x()</script><input autofocus>"#, #"<script>if (i<n && s === '"') x()</script><input data-no-autofocus>"#),
        // Markup a script writes into the page.
        (#"<script>e.innerHTML = '<input autofocus>'</script>"#, #"<script>e.innerHTML = '<input data-no-autofocus>'</script>"#),
        (#"<div><template shadowrootmode="closed"></template></div>"#, #"<div><template data-no-shadow="closed"></template></div>"#),
    ])
    func takesTheAttributeOut(_ source: String, _ comes: String) {
        #expect(WidgetMarkup.tamed(source) == comes)
    }

    @Test(arguments: [
        "<p>Set autofocus on the field.</p>",
        "autofocus",
        "<p>a < autofocus</p>",
        #"<p title="autofocus">x</p>"#,
        "<input autofocused>",
        "<code>shadowrootmode</code> is an attribute",
        #"<b>the autofocus</b> and the 'shadowrootmode' of it"#,
    ])
    func leavesTheWordsAlone(_ source: String) {
        #expect(WidgetMarkup.tamed(source) == source)
    }

    // A great many tags that never close are still read once through.
    @Test(.timeLimit(.minutes(1))) func isQuickOverWhatNeverCloses() {
        let source = String(repeating: "<a b='", count: 40000) + "<input autofocus>"
        #expect(WidgetMarkup.tamed(source).hasSuffix("<input data-no-autofocus>"))
    }
}
