import LanternLink
import LanternProtocol
import LanternStore
import LanternView
import Testing

@MainActor
@Suite("Where each chat was last seen")
struct SeenTests {
    @Test func knowsNothingUntilWhatWasKeptHasBeenRead() async {
        let seen = SeenMarks(store: MemorySecrets())
        #expect(seen.marks == nil)
        await seen.load()
        // The first launch: nothing is unread until the chats are listed and count as seen.
        #expect(seen.marks == nil)
        seen.settle([("a", 5), ("b", 7)])
        #expect(seen.marks == ["a": 5, "b": 7])
    }

    @Test func readsWhatTheReactNativeAppKeptAndDropsChatsNoLongerListed() async {
        let secrets = MemorySecrets()
        try? secrets.set(#"{"a":5,"gone":9,"bad":"x"}"#, for: "lantern.chats-seen")
        let seen = SeenMarks(store: secrets)
        await seen.load()
        #expect(seen.marks == ["a": 5, "gone": 9])
        seen.settle([("a", 6)])
        #expect(seen.marks == ["a": 5])
    }

    @Test func marksAChatSeenOnlyForwardAndUnreadAgain() async {
        let secrets = MemorySecrets()
        try? secrets.set(#"{"a":5}"#, for: "lantern.chats-seen")
        let seen = SeenMarks(store: secrets)
        await seen.load()
        seen.markSeen("a", at: 9)
        seen.markSeen("a", at: 3)
        #expect(seen.marks?["a"] == 9)
        seen.markUnread("a")
        #expect(seen.marks?["a"] == 0)
        seen.save()
        #expect(secrets.values["lantern.chats-seen"] == #"{"a":0}"#)
    }

    @Test func keepsOnlyTheNewestSixty() async {
        let secrets = MemorySecrets()
        let seen = SeenMarks(store: secrets)
        await seen.load()
        seen.settle((0 ..< 70).map { ("c\($0)", $0) })
        seen.save()
        let again = SeenMarks(store: secrets)
        await again.load()
        #expect(again.marks?.count == 60)
        #expect(again.marks?["c69"] == 69 && again.marks?["c9"] == nil)
    }
}

@MainActor
@Suite("Pinned chats")
struct PinTests {
    @Test func pinsTheNewestFirstUpToTwelveAndUnpins() async {
        let secrets = MemorySecrets()
        let pins = Pins(store: secrets)
        await pins.load()
        for i in 0 ..< 14 { pins.set("c\(i)", pinned: true) }
        #expect(pins.slots.count == 12 && pins.slots.first == "c13")
        pins.set("c13", pinned: false)
        #expect(!pins.slots.contains("c13"))
        #expect(secrets.values["lantern.pinned-chats"]?.hasPrefix(#"["c12""#) == true)
    }

    @Test func readsWhatTheReactNativeAppKeptAndDropsChatsThatAreGone() async {
        let secrets = MemorySecrets()
        try? secrets.set(#"["a","b",3]"#, for: "lantern.pinned-chats")
        let pins = Pins(store: secrets)
        await pins.load()
        #expect(pins.slots == ["a", "b"])
        pins.settle(["b", "c"])
        #expect(pins.slots == ["b"])
        // An empty list says nothing (the Mac hasn't listed yet).
        pins.settle([])
        #expect(pins.slots == ["b"])
    }
}

@MainActor
@Suite("Chats whose highlights page was opened")
struct HighlightChatsTests {
    @Test func noneUntilItsPageIsOpenedAndThenItStays() {
        let secrets = MemorySecrets()
        let chats = HighlightChats(store: secrets)
        #expect(!chats.has("a"))
        chats.open("a")
        chats.open("a")
        chats.open("b")
        #expect(chats.all == ["a", "b"])
        #expect(secrets.values["lantern.highlight-chats"] == #"["a","b"]"#)
        #expect(HighlightChats(store: secrets).has("a"))
    }

    @Test func keepsTheNewestSixtyAndIgnoresWhatCantBeRead() {
        let secrets = MemorySecrets()
        try? secrets.set(#"["a",3]"#, for: "lantern.highlight-chats")
        let chats = HighlightChats(store: secrets)
        #expect(chats.all == ["a"])
        for i in 0 ..< 60 { chats.open("c\(i)") }
        #expect(!chats.has("a") && chats.has("c0") && chats.has("c59"))
    }

    @Test func aChatThatIsGoneIsDroppedAndUnpairingForgetsAll() {
        let secrets = MemorySecrets()
        let chats = HighlightChats(store: secrets)
        chats.open("a")
        chats.open("b")
        chats.settle([])
        #expect(chats.has("a"))
        chats.settle(["b", "c"])
        #expect(!chats.has("a") && chats.has("b"))
        chats.forget()
        #expect(!chats.has("b"))
        #expect(secrets.values["lantern.highlight-chats"] == nil)
    }
}

@MainActor
@Suite("Home's grouping")
struct GroupingTests {
    @Test func isRecentUnlessProjectWasChosenAndIsKeptWhereTheReactNativeAppKeptIt() async {
        let secrets = MemorySecrets()
        let prefs = HomePrefs(store: secrets)
        #expect(prefs.grouping == .recent)
        prefs.grouping = .project
        #expect(secrets.values["lantern.home-grouping"] == "project")
        let again = HomePrefs(store: secrets)
        #expect(again.grouping == .project)
        try? secrets.set("nonsense", for: "lantern.home-grouping")
        #expect(HomePrefs(store: secrets).grouping == .recent)
    }

    @Test func foldedProjectsAreKeptWhereTheReactNativeAppKeptThem() {
        let secrets = MemorySecrets()
        try? secrets.set(#"["lantern","fuelfox"]"#, for: "lantern.home-folded")
        let prefs = HomePrefs(store: secrets)
        #expect(prefs.isFolded("lantern"))
        #expect(!prefs.isFolded("dawn"))
        prefs.toggleFolded("lantern")
        prefs.toggleFolded("dawn")
        #expect(!prefs.isFolded("lantern"))
        #expect(prefs.isFolded("dawn"))
        #expect(secrets.values["lantern.home-folded"] == #"["fuelfox","dawn"]"#)
        #expect(HomePrefs(store: secrets).folded == ["fuelfox", "dawn"])
    }

    @Test func foldedProjectsKeepTheNewest40AndIgnoreWhatCantBeRead() {
        let secrets = MemorySecrets()
        try? secrets.set(#"["a",3,"b"]"#, for: "lantern.home-folded")
        #expect(HomePrefs(store: secrets).folded == ["a", "b"])
        try? secrets.set("nonsense", for: "lantern.home-folded")
        #expect(HomePrefs(store: secrets).folded == [])
        let prefs = HomePrefs(store: secrets)
        for i in 0 ..< 45 { prefs.toggleFolded("p\(i)") }
        #expect(prefs.folded.count == 40)
        #expect(prefs.folded.first == "p5")
        #expect(prefs.folded.last == "p44")
    }
}

@MainActor
@Suite("What New chat remembers")
struct NewChatPrefsTests {
    @Test func theLastProjectAndAutoAreKeptWhereTheReactNativeAppKeptThem() {
        let secrets = MemorySecrets()
        let prefs = NewChatPrefs(store: secrets)
        #expect(prefs.lastProject == nil)
        #expect(prefs.permissions == .ask)
        prefs.lastProject = "/a/rayak"
        prefs.permissions = .auto
        #expect(secrets.values["lantern.last-project"] == "/a/rayak")
        #expect(secrets.values["lantern.new-chat-permissions"] == "auto")
        let again = NewChatPrefs(store: secrets)
        #expect(again.lastProject == "/a/rayak")
        #expect(again.permissions == .auto)
        try? secrets.set("nonsense", for: "lantern.new-chat-permissions")
        #expect(NewChatPrefs(store: secrets).permissions == .ask)
    }
}
