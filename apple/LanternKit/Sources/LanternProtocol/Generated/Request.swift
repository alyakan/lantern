// Generated from the Mac's Rust types by src-tauri (cargo test). Do not edit.
import Foundation

/// What a phone may ask. Nothing else is accepted: no commands, no files (not what Claude read from them either), no settings.
public enum Request: Codable, Sendable, Hashable {
    case listChats
    case listWaiting
    /// Events of the chat after number `after` from now on (0: from what is kept).
    /// `epoch`: the one Welcome gave when the phone got event `after`. Numbers start again each time Lantern starts, so
    /// from another epoch (or a number Lantern hasn't reached) the phone gets a Reset instead.
    case subscribe(Subscribe)
    /// The turns before the `hidden` ones a Reset left out (counted from the first), a page at a time.
    case earlier(Earlier)
    case unsubscribe(Unsubscribe)
    /// `client_id`: the phone's own id for the message, so it can match the hub's copy to the one it shows.
    /// `images`: pictures to go with it (the text may then be empty). Only sent to a Mac whose Welcome lists "images" in
    /// `features`: an older Mac would send the words without them and say nothing.
    case send(Send)
    case interrupt(Interrupt)
    /// `answers`: a question's answers (AskUserQuestion), by question. A phone never sends a tool's input: Lantern adds
    /// the answers to the input Claude sent (see answers.rs).
    case answer(Answer)
    case wake(Wake)
    /// One picture of a waiting Variations card (`index`, from 0), as a RemoteImage (a JPEG at most 1568 px). Only with "shapeitlive".
    case permissionImage(PermissionImage)
    /// One picture of a sent message (`record`: its UserText's; `count`: how many pictures that message had; `index`, from 0),
    /// as a RemoteImage (a JPEG at most 1568 px). A record two messages were joined into holds more than `count`: the
    /// message's own are its last, and an earlier one (which has no record of its own) is given its own from there when the
    /// counts show which they are. `null`: the Mac never will have that picture (the record lacks it, or it can't be sent, or
    /// the message was never written down and nothing runs or waits to run in the chat). An error may pass (not written down
    /// yet, busy, the chat not open). Only the pictures in the chat's own transcript;
    /// never a path. Only with "messagepictures".
    case messagePicture(MessagePicture)
    /// Turns one knob of a waiting Knobs card in the running app, and answers with a `RemoteKnobValue` (what the app has now: it
    /// clamps to its own range). Only with "shapeitlive".
    case tweakSet(TweakSet)
    /// Plays the waiting Knobs card's animation again in the running app. Only with "shapeitlive".
    case tweakReplay(TweakReplay)
    /// What the running app looks like, for a Knobs card whose input says `preview`: one picture of its screen, or with `replay`
    /// the animation played again and filmed. Answers with a `RemoteTweakPreview`. Only with "shapeitlive".
    case tweakPreview(TweakPreview)
    /// Closes a chat on the Mac, as closing it in the window's sidebar does (its conversation stays in History). Refused while
    /// the chat is working or waiting on someone (stop it first), and for a team's Lead or agent (the window decides that).
    /// Only sent to a Mac whose Welcome lists "close" in `features`: an older Mac ends the connection at a request it doesn't know.
    ///
    /// A team's Lead or agent is closed only with `agreed`: what CloseCheck said each of its agents would throw away, which the
    /// person was shown and accepted (none: nothing may be lost). An agent is stopped, its worktree and branch removed and its Lead
    /// told; a Lead closes with every agent, the agents first. Measured again on the Mac: more than was agreed is refused. A team's
    /// chat may be closed while it works (it is stopped). Only with "teamclose" in `features`.
    ///
    /// `thread`: the lasting id of the thread that was shown (RemoteThreadStory). Refused when `slot` is another one by now.
    case close(Close)
    /// What closing a team's Lead or agent would throw away: for an agent, its own work; for a Lead, each of its agents'. Answered
    /// with a RemoteCloseCheck (no agents for a chat that isn't a team's). Only sent to a Mac whose Welcome lists "teamclose".
    /// `thread`: as for Close.
    case closeCheck(CloseCheck)
    /// Names a chat, as the History menu's Rename does on the Mac (the name beats every other title, and the window's chat takes it
    /// too). Refused for a chat that has no conversation yet, and for a name with nothing in it.
    /// Only sent to a Mac whose Welcome lists "rename" in `features`: an older Mac ends the connection at a request it doesn't know.
    case rename(Rename)
    /// Makes a chat of the project in `folder` (one of Request::Projects' ids) its coordinator: the Mac's window picks (or starts) the
    /// Lead and takes the project's open chats under it as threads. Only sent to a Mac whose Welcome lists "coordinator" in `features`.
    case startCoordinator(StartCoordinator)
    /// The user starts the thread suggestion `id` of the coordinator `slot` (RemoteChat's `suggestions`): it runs in a worktree with
    /// the coordinator's brief. Answered with the new thread's slot. Only sent to a Mac whose Welcome lists "coordinator".
    case startSuggestedThread(StartSuggestedThread)
    /// The user dismisses the thread suggestion `id` of the coordinator `slot`. Only sent to a Mac whose Welcome lists "coordinator".
    case dismissSuggestedThread(DismissSuggestedThread)
    /// Marks the thread `slot` (a chat that has a Lead) done, or open again: a resolved thread folds away. The Mac's window keeps it.
    /// Only sent to a Mac whose Welcome lists "coordinator".
    case resolveThread(ResolveThread)
    /// The story of the thread `slot` (a RemoteThreadStory): its goal, steps, facts, pictures and merge proposal. Answered with it. Only
    /// sent to a Mac whose Welcome lists "threadexperience".
    case threadStory(ThreadStory)
    /// One of the pictures of that story, by the id the story gave it: answered with a RemoteImage (at most `IMAGE_BYTES_MAX`). Only
    /// sent to a Mac whose Welcome lists "threadexperience".
    case threadPicture(ThreadPicture)
    /// The user approves the merge their coordinator proposed for the thread `slot`, as Merge on the Mac's card does (the Mac
    /// merges exactly what the proposal showed, and says no if the branch changed). Only sent to a Mac whose Welcome lists
    /// "threadexperience" and "mergeconfirm" (an older phone, which sends no `token`, is told to update). `token` is the open proposal's (RemoteThreadMerge's): a different or missing one is refused. `confirmed` says
    /// yes to "merge anyway?" over tests that are running or failed on this branch (RemoteMergeTests' `confirm`); without it the Mac
    /// refuses then.
    case approveThreadMerge(ApproveThreadMerge)
    /// Turns the coordinator `slot`'s "Let it answer its threads' approvals" on or off (RemoteChat's `answers_approvals`). It works only while
    /// the chat's Permissions are Auto, and the Mac says nothing different when they aren't. Only sent to a Mac whose Welcome lists
    /// "answerapprovals".
    case setAnswerApprovals(SetAnswerApprovals)
    /// The projects a chat may be started in from the phone.
    case projects
    /// Starts a chat in `project` (one of Projects' ids) with `text` as its first message, without switching what the Mac's
    /// window shows. It starts on Ask unless `permissions` says Auto and the Mac lets phones use Auto, whatever the project's
    /// Permissions were; `preset` (one of Controls' ids) is the models it runs on, else the project's own.
    case newChat(NewChat)
    /// What a phone may choose: whether Auto is allowed, and the presets. Only sent to a Mac that said it has them
    /// (Welcome's `features`): an older Mac ends the connection at a request it doesn't know.
    case controls
    /// Provider-neutral settings and operations, only sent when Welcome lists "conversation".
    ///
    /// `when`, for a change to a chat that is working (only to a Mac whose Welcome lists "switchbusy"): `now` stops it, changes it
    /// and tells it to carry on; `finished` changes it once its turn ends. Left out, a busy chat's change is refused, as before.
    /// The same goes for SetPermissions, SetPreset and SetWorkflow.
    case conversationSettings(ConversationSettings)
    case conversationAction(ConversationAction)
    /// Puts a chat on Ask or Auto (its claude restarts on the same session). Refused for Auto unless the Mac lets phones use
    /// it, and while the chat is working or waiting on someone: the restart would drop what it is doing.
    case setPermissions(SetPermissions)
    /// Puts a chat on one of Controls' presets (its claude restarts on the same session), under the same conditions.
    case setPreset(SetPreset)
    /// Moves a chat to one of Controls' `accounts` (`account` null: the default login). Its claude restarts on the same conversation,
    /// which the other account reads again from the start. Only while the chat is idle (never held for later), and never
    /// a thread (it runs on its coordinator's account) or a chat on another provider than Claude Code. A chat with threads takes
    /// them along: one that is busy follows once it rests. Only sent to a Mac whose Welcome lists "accounts", and for a chat with
    /// threads "threadaccounts".
    case setAccount(SetAccount)
    /// Continue for a chat paused after its cap of automatic turns (RemoteChat::auto_paused): it counts again, and the notes
    /// that waited go to it, once and in order. Only sent to a Mac whose Welcome lists "autoturns".
    case continueAutoTurns(ContinueAutoTurns)
    /// A phone wants highlights for this chat, or no longer does (no phone asks for that yet). Claude is told with the next
    /// message, so nothing restarts; only a Claude chat is. Only sent to a Mac whose Welcome lists "highlights".
    case setHighlights(SetHighlights)
    /// Puts a chat on Chat or Step by step (its claude restarts on the same session), under the same conditions. Not a team's
    /// Lead, and not onto Team: a team is started and left on the Mac. Only sent to a Mac whose Welcome lists "workflow".
    case setWorkflow(SetWorkflow)
    /// What Claude would do next, from the recent chats: up to three drafts. Made by a short call to a small model, so
    /// they are kept for a while and shared by every phone; `refresh` asks again (not within a minute of the last time).
    case suggest(Suggest)
    /// What Claude would do next in this one chat, from its last few turns: up to three drafts, made by a Sonnet call and
    /// kept per chat for a while (see suggest.rs); `refresh` asks again. Only sent to a Mac whose Welcome lists "cruise".
    case cruise(Cruise)
    /// One file's diff, as unified-diff text: from the chat's start, or (`scope`, only to a Mac whose Welcome lists
    /// "changescopes") against the last commit or where the branch left the default one. Without a scope: the chat's.
    case diff(Diff)
    /// The files changed in one of the Changes pane's views, as RemoteChanges: what the chat changed (its edits and what
    /// changed beside them, as the Mac's Changes tab lists it), everything uncommitted, or the branch's commits. Only sent to a
    /// Mac whose Welcome lists "changescopes".
    case changes(Changes)
    /// A reviewed file's diff, as unified-diff text: in the pull request or branch the chat is reviewing (its last review_target
    /// call), or, when it isn't reviewing anything, the chat's own change to it (as Diff). `path` is as the review's page names
    /// it, relative to the repository or absolute in it. Only sent to a Mac whose Welcome lists "reviewdiff".
    case reviewDiff(ReviewDiff)
    /// The artifacts in the chat's folder (`.lantern/artifacts/`), newest first, as a list of RemoteArtifact. Only sent to a Mac
    /// whose Welcome lists "artifacts" in `features`: an older Mac ends the connection at a request it doesn't know.
    case artifacts(Artifacts)
    /// One artifact's text, by the `name` Artifacts listed: Markdown and Mermaid as written; HTML and SVG with what makes a page
    /// reach a server on its own taken out (artifacts.rs `defuse`), for the phone to draw with scripts off. At most 1 MB: a page
    /// of any size comes by ArtifactPiece.
    case artifactRead(ArtifactRead)
    /// One piece of what ArtifactRead gives, of a page of any size, answered with a RemoteArtifactPiece: the text from byte
    /// `from` of it on. `version` is the mark of the text the earlier pieces came from (none for the first): when the Mac's is
    /// another, the answer starts that one over from the beginning, under its own mark. The phone asks for the next piece once
    /// the last has arrived. Only sent to a Mac whose Welcome lists "artifactpieces".
    case artifactPiece(ArtifactPiece)
    /// One piece of a picture lying beside a page, answered with a RemoteArtifactPicture: `name` is its path from
    /// `.lantern/artifacts/`, `from` and `version` are as for ArtifactPiece, and `width` is the most pixels the phone shows a
    /// picture across (a wider one is narrowed first). Only sent to a Mac whose Welcome lists "artifactpictures".
    case artifactPicture(ArtifactPicture)
    /// The files of the chat's folder whose path best matches `query` (by name first), as a list of paths from the folder:
    /// at most files.rs PHONE_FIND_MAX, never one where keys or passwords are kept (files.rs `phone_secret`). Only sent to a
    /// Mac whose Welcome lists "files".
    case fileFind(FileFind)
    /// One file's text, by a path FileFind gave: only inside the chat's folder (not through a link out of it), never a secret,
    /// at most files.rs PHONE_READ_MAX, and text. The phone shows it to pick lines from for a message ("Add code").
    case fileRead(FileRead)
    /// What a finished step of the chat printed (a command's output, a skill's, a helper's report, an MCP tool's), as text,
    /// cut to STEP_OUTPUT_MAX. Never what Claude read from a file or the web (hub.rs `output_may_be_read`). Only what the Mac
    /// still keeps of the chat: an older step may be gone, which is an error. Only sent to a Mac whose Welcome lists "output".
    case stepOutput(StepOutput)
    /// Runs `command` (what was typed after "!") in the chat's folder, as the window's own "!" mode does: in a terminal of its
    /// own, outside claude. `id` is the phone's id for it (see `phone_shell_id`); its output comes back as the chat's
    /// ShellStarted, ShellOutput, ShellSecret and ShellDone events. The phone asks the user first, with the exact command
    /// shown: each command is one deliberate swipe. Refused for a chat that is asleep. Only sent to a Mac whose Welcome lists
    /// "shell" in `features`: an older Mac ends the connection at a request it doesn't know.
    case shell(Shell)
    /// Types `text` and Enter into the running command `id`: the reply to what it asked (a password, a code, y/n).
    case shellInput(ShellInput)
    /// Stops the running command `id` and what it started.
    case shellStop(ShellStop)
    /// A new one-time pairing code for another device (the QR code the Mac's own Show a pairing code makes), so a phone that is
    /// already paired can show it to a second device when the Mac is out of reach. Any code the Mac's window is showing stops
    /// working. Only sent to a Mac whose Welcome lists "pair" in `features`: an older Mac ends the connection at a request it
    /// doesn't know.
    case pairOffer
    /// The Mac's disk and the items of it that are safe to clear (see RemoteStorage). Only sent to a Mac whose Welcome lists
    /// "storage" in `features`: an older Mac ends the connection at a request it doesn't know.
    case storage
    /// Starts a scan of the Mac's storage, in the background (the answer is at once; ask Storage to see how it goes).
    case storageScan
    /// Clears the items with these ids (ones Storage listed) that are still safe to clear on the Mac now, in the background:
    /// the answer is how many were started and about how many bytes. The Mac decides what is safe, never the phone, and
    /// ignores any id that isn't (a Review or Blocked item, a project, the Trash). Refused for a scan older than an hour. The
    /// phone asks Face ID and a swipe first, with the list shown.
    case storageClear(StorageClear)
    /// The user's own to-do list for a project (a folder Projects lists, or the token a reminder's push named it by), as RemoteUserTodos.
    /// Not Claude's plan (RemoteEvent::Todos). Only sent to a Mac whose Welcome lists "todos" in `features`.
    case todos(Todos)
    /// One change to that list, by the user on the phone; the answer is the list after it.
    case todoEdit(TodoEdit)
    /// The token Expo's push service delivers this phone's notifications with.
    case pushToken(PushToken)
    /// The key the phone made for the words of its notifications (32 bytes, standard base64): the Mac encrypts what a prompt
    /// asks with it, the phone's notification extension decrypts it, and Apple carries only what it can't read. Sent again each
    /// time the phone connects, since it replaces the one before. Only sent to a Mac whose Welcome lists "pushkey" in `features`.
    case pushKey(PushKey)
    /// What the phone shows on its lock screen: the card for the chat it last messaged (`card`, None when there is none now)
    /// and the token for starting one by push (`start_token`). The whole state each time: it replaces what was said before.
    /// Only sent to a Mac whose Welcome lists "liveactivity" in `features`.
    case liveActivity(LiveActivity)
    /// The Desk as the Mac's window has it, as RemoteDesk (also pushed as ServerMessage::Desk when it changes, to a phone that said
    /// "desk"). Only sent to a Mac whose Welcome lists "desk" in `features`.
    case desk
    /// Where `text`, typed on the phone's Desk `desk`, goes (RemoteDeskRoute): one quick call to a small model on the Mac, shown the
    /// Desk's chats as data. Nothing is sent: the phone sends the user's words there itself. A "which chat had…" answer brings
    /// the title and a line of past chats of the Desk's projects, closed ones too (History's search, as on the Mac's Desk).
    case deskRoute(DeskRoute)
    /// The Desk talks (RemoteDeskTalk): what it says back to `text`, typed on the phone's Desk `desk`, given the last few
    /// `history` exchanges there, and what it does with it (as DeskRoute does). Only sent to a Mac whose Welcome lists "desktalk".
    case deskTalk(DeskTalk)
    /// What came back from chat `slot` of Desk `desk` to the Desk message `text` sent there after the chat's event `after`
    /// (RemoteDeskReply): the turn it started, once finished, summed up. Only sent to a Mac whose Welcome lists "desktalk".
    case deskReply(DeskReply)
    /// Shows only `project` (one of Request::Projects' ids) on the Mac's sidebar and on every phone that follows it, or every project
    /// again (None). The window does it, and says so back as ServerMessage::Single. Only sent to a Mac whose Welcome lists "single".
    case setSingle(SetSingle)
    /// Your work as the Mac's window has it, as RemoteWork (also pushed as ServerMessage::Work when it changes, to a phone that said
    /// "work"). Only sent to a Mac whose Welcome lists "work" in `features`.
    case work
    /// Does the step of the item `key` as the Desk's button does (RemoteWorkStep): the Mac sends a message it wrote to the chat on the
    /// item's branch, or starts a chat on Ask. The phone sends no words, only the `sig` it was shown the item with: a step that
    /// moved on since, or was sent already, is refused.
    case workStep(WorkStep)
    /// Asks the Mac to look at git, GitHub and Linear again (it won't more than every 15 seconds).
    case workRefresh
    /// The work web Claude sent that waits for the user's Run, oldest first, as RemoteWebCard (also pushed as ServerMessage::WebCards
    /// when it changes, to a phone that said "webclaude"). Only sent to a Mac whose Welcome lists "webclaude".
    case webCards
    /// Runs (`run`) or declines the web card `id`, as its Run card on the Mac does: in `project` (one of Projects' ids) when the user
    /// picked one, else the card's own. A card that was answered already, on the Mac or another phone, is refused. Only sent to a Mac
    /// whose Welcome lists "webclaude".
    case webRun(WebRun)
    /// The chat's project's pull requests, as RemotePulls; `fresh` asks GitHub again rather than what the Mac kept (it won't more
    /// than every 15 seconds). Only sent to a Mac whose Welcome lists "pulls".
    case pulls(Pulls)
    /// Does the step behind a Pull requests button: the phone sends only the `key` it was shown; the Mac looks again and writes the
    /// message itself (to the chat on that branch, or a new one). A step that is gone since is refused. The answer is what the Mac
    /// did, as a sentence. Only sent to a Mac whose Welcome lists "pulls".
    case pullStep(PullStep)
    /// The chat's project's dashboards, as a list of RemoteDashboard. Only sent to a Mac whose Welcome lists "dashboards".
    case dashboards(Dashboards)
    /// Trusts the dashboard `file` as the phone showed it: `hash` must be what the file holds now. The phone asks Face ID first.
    /// Only sent to a Mac whose Welcome lists "dashboards".
    case dashboardTrust(DashboardTrust)
    /// A project's release card (a RemoteShip), for a project of Request::Projects. Only sent to a Mac whose Welcome lists "ship", by a
    /// phone that said "ship" in its Hello.
    case ship(Ship)
    /// Starts a ship or a publish of the project, as the offer the phone showed: `action` is "ship" or "publish" (anything else is
    /// refused), `which` is for a ship, and `token` is the offer's. The phone asks Face ID first. Only sent to a Mac that lists "ship".
    case shipStart(ShipStart)
    /// Asks the Mac for the one-time code a ShipStart must carry: the phone asks it right after its Face ID, for the offer `token` of
    /// `folder`. The answer is a RemoteShipConfirm. A new ask replaces the phone's earlier code. Only sent to a Mac that lists "ship".
    case shipPrepare(ShipPrepare)
    /// Stops the project's release that is running. Only sent to a Mac that lists "ship".
    case shipStop(ShipStop)
    /// Registers (or with no token, forgets) the push token of the phone's Ship Live Activity for the project: the Mac pushes the run's
    /// progress to it, and its end says whether Publish is waiting. Only sent to a Mac that lists "ship".
    case shipLive(ShipLive)
    /// Insights for a stretch of time (crate::insights::Insights): where the usage goes, what got done, how the user works, whether
    /// the savings work. Only sent to a Mac whose Welcome lists "insights".
    case insights(InsightsPayload)
    /// A `op` this phone doesn't know yet (sent by a newer Mac).
    case unknown(String)

    public struct Subscribe: Codable, Sendable, Hashable {
        public var after: Int
        public var epoch: Int
        public var slot: String

        public init(after: Int, epoch: Int, slot: String) {
            self.after = after
            self.epoch = epoch
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case after
            case epoch
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            after = try c.decode(Int.self, forKey: .after)
            epoch = try c.decode(Int.self, forKey: .epoch)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(after, forKey: .after)
            try c.encode(epoch, forKey: .epoch)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Earlier: Codable, Sendable, Hashable {
        public var hidden: Int
        public var slot: String

        public init(hidden: Int, slot: String) {
            self.hidden = hidden
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case hidden
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            hidden = try c.decode(Int.self, forKey: .hidden)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(hidden, forKey: .hidden)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Unsubscribe: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Send: Codable, Sendable, Hashable {
        public var clientId: String
        public var images: [RemoteImage]?
        public var slot: String
        public var text: String

        public init(clientId: String, images: [RemoteImage]? = nil, slot: String, text: String) {
            self.clientId = clientId
            self.images = images
            self.slot = slot
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case clientId = "client_id"
            case images
            case slot
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            clientId = try c.decode(String.self, forKey: .clientId)
            images = try c.decodeIfPresent([RemoteImage].self, forKey: .images)
            slot = try c.decode(String.self, forKey: .slot)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(clientId, forKey: .clientId)
            try c.encodeIfPresent(images, forKey: .images)
            try c.encode(slot, forKey: .slot)
            try c.encode(text, forKey: .text)
        }
    }

    public struct Interrupt: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Answer: Codable, Sendable, Hashable {
        public var allow: Bool
        public var answers: [String: String]?
        public var message: String?
        public var requestId: String
        public var slot: String

        public init(allow: Bool, answers: [String: String]? = nil, message: String? = nil, requestId: String, slot: String) {
            self.allow = allow
            self.answers = answers
            self.message = message
            self.requestId = requestId
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case allow
            case answers
            case message
            case requestId = "request_id"
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            allow = try c.decode(Bool.self, forKey: .allow)
            answers = try c.decodeIfPresent([String: String].self, forKey: .answers)
            message = try c.decodeIfPresent(String.self, forKey: .message)
            requestId = try c.decode(String.self, forKey: .requestId)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(allow, forKey: .allow)
            try c.encodeIfPresent(answers, forKey: .answers)
            try c.encodeIfPresent(message, forKey: .message)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Wake: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct PermissionImage: Codable, Sendable, Hashable {
        public var index: Int
        public var requestId: String
        public var slot: String

        public init(index: Int, requestId: String, slot: String) {
            self.index = index
            self.requestId = requestId
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case index
            case requestId = "request_id"
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            index = try c.decode(Int.self, forKey: .index)
            requestId = try c.decode(String.self, forKey: .requestId)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(index, forKey: .index)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct MessagePicture: Codable, Sendable, Hashable {
        public var count: Int
        public var index: Int
        public var record: String
        public var slot: String

        public init(count: Int, index: Int, record: String, slot: String) {
            self.count = count
            self.index = index
            self.record = record
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case count
            case index
            case record
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            count = try c.decode(Int.self, forKey: .count)
            index = try c.decode(Int.self, forKey: .index)
            record = try c.decode(String.self, forKey: .record)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(count, forKey: .count)
            try c.encode(index, forKey: .index)
            try c.encode(record, forKey: .record)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct TweakSet: Codable, Sendable, Hashable {
        public var id: String
        public var requestId: String
        public var slot: String
        public var value: Double

        public init(id: String, requestId: String, slot: String, value: Double) {
            self.id = id
            self.requestId = requestId
            self.slot = slot
            self.value = value
        }

        enum CodingKeys: String, CodingKey {
            case id
            case requestId = "request_id"
            case slot
            case value
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            requestId = try c.decode(String.self, forKey: .requestId)
            slot = try c.decode(String.self, forKey: .slot)
            value = try c.decode(Double.self, forKey: .value)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(slot, forKey: .slot)
            try c.encode(value, forKey: .value)
        }
    }

    public struct TweakReplay: Codable, Sendable, Hashable {
        public var requestId: String
        public var slot: String

        public init(requestId: String, slot: String) {
            self.requestId = requestId
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case requestId = "request_id"
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            requestId = try c.decode(String.self, forKey: .requestId)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct TweakPreview: Codable, Sendable, Hashable {
        public var replay: Bool
        public var requestId: String
        public var slot: String

        public init(replay: Bool, requestId: String, slot: String) {
            self.replay = replay
            self.requestId = requestId
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case replay
            case requestId = "request_id"
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            replay = try c.decode(Bool.self, forKey: .replay)
            requestId = try c.decode(String.self, forKey: .requestId)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(replay, forKey: .replay)
            try c.encode(requestId, forKey: .requestId)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Close: Codable, Sendable, Hashable {
        public var agreed: [String: RemoteAgreed]?
        public var slot: String
        public var thread: String?

        public init(agreed: [String: RemoteAgreed]? = nil, slot: String, thread: String? = nil) {
            self.agreed = agreed
            self.slot = slot
            self.thread = thread
        }

        enum CodingKeys: String, CodingKey {
            case agreed
            case slot
            case thread
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            agreed = try c.decodeIfPresent([String: RemoteAgreed].self, forKey: .agreed)
            slot = try c.decode(String.self, forKey: .slot)
            thread = try c.decodeIfPresent(String.self, forKey: .thread)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(agreed, forKey: .agreed)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(thread, forKey: .thread)
        }
    }

    public struct CloseCheck: Codable, Sendable, Hashable {
        public var slot: String
        public var thread: String?

        public init(slot: String, thread: String? = nil) {
            self.slot = slot
            self.thread = thread
        }

        enum CodingKeys: String, CodingKey {
            case slot
            case thread
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
            thread = try c.decodeIfPresent(String.self, forKey: .thread)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(thread, forKey: .thread)
        }
    }

    public struct Rename: Codable, Sendable, Hashable {
        public var slot: String
        public var title: String

        public init(slot: String, title: String) {
            self.slot = slot
            self.title = title
        }

        enum CodingKeys: String, CodingKey {
            case slot
            case title
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
            title = try c.decode(String.self, forKey: .title)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
            try c.encode(title, forKey: .title)
        }
    }

    public struct StartCoordinator: Codable, Sendable, Hashable {
        public var folder: String

        public init(folder: String) {
            self.folder = folder
        }

        enum CodingKeys: String, CodingKey {
            case folder
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            folder = try c.decode(String.self, forKey: .folder)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(folder, forKey: .folder)
        }
    }

    public struct StartSuggestedThread: Codable, Sendable, Hashable {
        public var id: String
        public var slot: String

        public init(id: String, slot: String) {
            self.id = id
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case id
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct DismissSuggestedThread: Codable, Sendable, Hashable {
        public var id: String
        public var slot: String

        public init(id: String, slot: String) {
            self.id = id
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case id
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ResolveThread: Codable, Sendable, Hashable {
        public var resolved: Bool
        public var slot: String

        public init(resolved: Bool, slot: String) {
            self.resolved = resolved
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case resolved
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            resolved = try c.decode(Bool.self, forKey: .resolved)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(resolved, forKey: .resolved)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ThreadStory: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ThreadPicture: Codable, Sendable, Hashable {
        public var id: String
        public var slot: String

        public init(id: String, slot: String) {
            self.id = id
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case id
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ApproveThreadMerge: Codable, Sendable, Hashable {
        public var confirmed: Bool
        public var slot: String
        public var token: String

        public init(confirmed: Bool = false, slot: String, token: String = "") {
            self.confirmed = confirmed
            self.slot = slot
            self.token = token
        }

        enum CodingKeys: String, CodingKey {
            case confirmed
            case slot
            case token
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            confirmed = try c.decodeIfPresent(Bool.self, forKey: .confirmed) ?? false
            slot = try c.decode(String.self, forKey: .slot)
            token = try c.decodeIfPresent(String.self, forKey: .token) ?? ""
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(confirmed, forKey: .confirmed)
            try c.encode(slot, forKey: .slot)
            try c.encode(token, forKey: .token)
        }
    }

    public struct SetAnswerApprovals: Codable, Sendable, Hashable {
        public var on: Bool
        public var slot: String

        public init(on: Bool, slot: String) {
            self.on = on
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case on
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            on = try c.decode(Bool.self, forKey: .on)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(on, forKey: .on)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct NewChat: Codable, Sendable, Hashable {
        /// One of Controls' `accounts` ids: the Claude account it runs on, else the default login. Only sent to a Mac whose Welcome
        /// lists "accounts" (left out, not null, when nothing was chosen). Refused with a provider other than Claude Code.
        public var account: String?
        /// One of the effort levels its model (or, with none chosen, its provider) takes; never with a `preset`. As `model` is sent.
        public var effort: String?
        /// Pictures to go with the first message: only sent to a Mac whose Welcome lists "newchatimages" (left out, not null, when
        /// there are none, as `provider` is).
        public var images: [RemoteImage]?
        /// One of Controls' `models` for where it runs, else the project's own; never with a `preset`, which is a model of its own
        /// for each role. Only sent to a Mac whose Welcome lists "newchatmodel" (left out, not null, when nothing was chosen).
        public var model: String?
        public var permissions: RemotePermissions?
        public var preset: String?
        public var project: String
        /// One of Controls' `providers` ids: where it runs, else the project's own. Never sent unless Controls listed it (and left out,
        /// not null, when nothing was chosen, so a Mac that doesn't know the field is never sent it).
        public var provider: String?
        /// The phone's own id for this start (letters, digits and "-"; only to a Mac whose Welcome lists "newchatstart"). Asked again
        /// with the same id, the Mac answers with the chat it made for it, never a second one. With it, `text` may be empty: the chat
        /// starts with no message and the phone sends the first one itself.
        public var startId: String?
        public var text: String
        /// Step by step, or else a plain Chat. A team is started on the Mac.
        public var workflow: RemoteWorkflow?

        public init(account: String? = nil, effort: String? = nil, images: [RemoteImage]? = nil, model: String? = nil, permissions: RemotePermissions? = nil, preset: String? = nil, project: String, provider: String? = nil, startId: String? = nil, text: String, workflow: RemoteWorkflow? = nil) {
            self.account = account
            self.effort = effort
            self.images = images
            self.model = model
            self.permissions = permissions
            self.preset = preset
            self.project = project
            self.provider = provider
            self.startId = startId
            self.text = text
            self.workflow = workflow
        }

        enum CodingKeys: String, CodingKey {
            case account
            case effort
            case images
            case model
            case permissions
            case preset
            case project
            case provider
            case startId = "start_id"
            case text
            case workflow
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            account = try c.decodeIfPresent(String.self, forKey: .account)
            effort = try c.decodeIfPresent(String.self, forKey: .effort)
            images = try c.decodeIfPresent([RemoteImage].self, forKey: .images)
            model = try c.decodeIfPresent(String.self, forKey: .model)
            permissions = try c.decodeIfPresent(RemotePermissions.self, forKey: .permissions)
            preset = try c.decodeIfPresent(String.self, forKey: .preset)
            project = try c.decode(String.self, forKey: .project)
            provider = try c.decodeIfPresent(String.self, forKey: .provider)
            startId = try c.decodeIfPresent(String.self, forKey: .startId)
            text = try c.decode(String.self, forKey: .text)
            workflow = try c.decodeIfPresent(RemoteWorkflow.self, forKey: .workflow)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(account, forKey: .account)
            try c.encodeIfPresent(effort, forKey: .effort)
            try c.encodeIfPresent(images, forKey: .images)
            try c.encodeIfPresent(model, forKey: .model)
            try c.encodeIfPresent(permissions, forKey: .permissions)
            try c.encodeIfPresent(preset, forKey: .preset)
            try c.encode(project, forKey: .project)
            try c.encodeIfPresent(provider, forKey: .provider)
            try c.encodeIfPresent(startId, forKey: .startId)
            try c.encode(text, forKey: .text)
            try c.encodeIfPresent(workflow, forKey: .workflow)
        }
    }

    public struct ConversationSettings: Codable, Sendable, Hashable {
        public var change: JSONValue?
        public var slot: String
        public var when: RemoteWhen?

        public init(change: JSONValue? = nil, slot: String, when: RemoteWhen? = nil) {
            self.change = change
            self.slot = slot
            self.when = when
        }

        enum CodingKeys: String, CodingKey {
            case change
            case slot
            case when
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            change = try c.decodeIfPresent(JSONValue.self, forKey: .change)
            slot = try c.decode(String.self, forKey: .slot)
            when = try c.decodeIfPresent(RemoteWhen.self, forKey: .when)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(change, forKey: .change)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(when, forKey: .when)
        }
    }

    public struct ConversationAction: Codable, Sendable, Hashable {
        public var action: String
        public var slot: String

        public init(action: String, slot: String) {
            self.action = action
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case action
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            action = try c.decode(String.self, forKey: .action)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(action, forKey: .action)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct SetPermissions: Codable, Sendable, Hashable {
        public var permissions: RemotePermissions
        public var slot: String
        public var when: RemoteWhen?

        public init(permissions: RemotePermissions, slot: String, when: RemoteWhen? = nil) {
            self.permissions = permissions
            self.slot = slot
            self.when = when
        }

        enum CodingKeys: String, CodingKey {
            case permissions
            case slot
            case when
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            permissions = try c.decode(RemotePermissions.self, forKey: .permissions)
            slot = try c.decode(String.self, forKey: .slot)
            when = try c.decodeIfPresent(RemoteWhen.self, forKey: .when)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(permissions, forKey: .permissions)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(when, forKey: .when)
        }
    }

    public struct SetPreset: Codable, Sendable, Hashable {
        public var preset: String
        public var slot: String
        public var when: RemoteWhen?

        public init(preset: String, slot: String, when: RemoteWhen? = nil) {
            self.preset = preset
            self.slot = slot
            self.when = when
        }

        enum CodingKeys: String, CodingKey {
            case preset
            case slot
            case when
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            preset = try c.decode(String.self, forKey: .preset)
            slot = try c.decode(String.self, forKey: .slot)
            when = try c.decodeIfPresent(RemoteWhen.self, forKey: .when)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(preset, forKey: .preset)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(when, forKey: .when)
        }
    }

    public struct SetAccount: Codable, Sendable, Hashable {
        public var account: String?
        public var slot: String

        public init(account: String? = nil, slot: String) {
            self.account = account
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case account
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            account = try c.decodeIfPresent(String.self, forKey: .account)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(account, forKey: .account)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ContinueAutoTurns: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct SetHighlights: Codable, Sendable, Hashable {
        public var on: Bool
        public var slot: String

        public init(on: Bool, slot: String) {
            self.on = on
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case on
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            on = try c.decode(Bool.self, forKey: .on)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(on, forKey: .on)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct SetWorkflow: Codable, Sendable, Hashable {
        public var slot: String
        public var when: RemoteWhen?
        public var workflow: RemoteWorkflow

        public init(slot: String, when: RemoteWhen? = nil, workflow: RemoteWorkflow) {
            self.slot = slot
            self.when = when
            self.workflow = workflow
        }

        enum CodingKeys: String, CodingKey {
            case slot
            case when
            case workflow
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
            when = try c.decodeIfPresent(RemoteWhen.self, forKey: .when)
            workflow = try c.decode(RemoteWorkflow.self, forKey: .workflow)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(when, forKey: .when)
            try c.encode(workflow, forKey: .workflow)
        }
    }

    public struct Suggest: Codable, Sendable, Hashable {
        public var refresh: Bool

        public init(refresh: Bool) {
            self.refresh = refresh
        }

        enum CodingKeys: String, CodingKey {
            case refresh
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            refresh = try c.decode(Bool.self, forKey: .refresh)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(refresh, forKey: .refresh)
        }
    }

    public struct Cruise: Codable, Sendable, Hashable {
        public var refresh: Bool
        public var slot: String

        public init(refresh: Bool, slot: String) {
            self.refresh = refresh
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case refresh
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            refresh = try c.decode(Bool.self, forKey: .refresh)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(refresh, forKey: .refresh)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Diff: Codable, Sendable, Hashable {
        public var path: String
        public var scope: RemoteChangeScope?
        public var slot: String

        public init(path: String, scope: RemoteChangeScope? = nil, slot: String) {
            self.path = path
            self.scope = scope
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case path
            case scope
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            path = try c.decode(String.self, forKey: .path)
            scope = try c.decodeIfPresent(RemoteChangeScope.self, forKey: .scope)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(path, forKey: .path)
            try c.encodeIfPresent(scope, forKey: .scope)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Changes: Codable, Sendable, Hashable {
        public var scope: RemoteChangeScope
        public var slot: String

        public init(scope: RemoteChangeScope, slot: String) {
            self.scope = scope
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case scope
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            scope = try c.decode(RemoteChangeScope.self, forKey: .scope)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(scope, forKey: .scope)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ReviewDiff: Codable, Sendable, Hashable {
        public var path: String
        public var slot: String

        public init(path: String, slot: String) {
            self.path = path
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case path
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            path = try c.decode(String.self, forKey: .path)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(path, forKey: .path)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Artifacts: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ArtifactRead: Codable, Sendable, Hashable {
        public var name: String
        public var slot: String

        public init(name: String, slot: String) {
            self.name = name
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case name
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(name, forKey: .name)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ArtifactPiece: Codable, Sendable, Hashable {
        public var from: Int
        public var name: String
        /// The phone shows the pictures lying beside a page: its `<img>`s that name one link `lantern-picture:` instead of being
        /// switched off, and it asks for each with ArtifactPicture. Only sent to a Mac whose Welcome lists "artifactpictures".
        public var pictures: Bool?
        public var slot: String
        public var version: String?

        public init(from: Int, name: String, pictures: Bool? = nil, slot: String, version: String? = nil) {
            self.from = from
            self.name = name
            self.pictures = pictures
            self.slot = slot
            self.version = version
        }

        enum CodingKeys: String, CodingKey {
            case from
            case name
            case pictures
            case slot
            case version
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            from = try c.decode(Int.self, forKey: .from)
            name = try c.decode(String.self, forKey: .name)
            pictures = try c.decodeIfPresent(Bool.self, forKey: .pictures)
            slot = try c.decode(String.self, forKey: .slot)
            version = try c.decodeIfPresent(String.self, forKey: .version)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(from, forKey: .from)
            try c.encode(name, forKey: .name)
            try c.encodeIfPresent(pictures, forKey: .pictures)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(version, forKey: .version)
        }
    }

    public struct ArtifactPicture: Codable, Sendable, Hashable {
        public var from: Int
        public var name: String
        public var slot: String
        public var version: String?
        public var width: Int

        public init(from: Int, name: String, slot: String, version: String? = nil, width: Int) {
            self.from = from
            self.name = name
            self.slot = slot
            self.version = version
            self.width = width
        }

        enum CodingKeys: String, CodingKey {
            case from
            case name
            case slot
            case version
            case width
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            from = try c.decode(Int.self, forKey: .from)
            name = try c.decode(String.self, forKey: .name)
            slot = try c.decode(String.self, forKey: .slot)
            version = try c.decodeIfPresent(String.self, forKey: .version)
            width = try c.decode(Int.self, forKey: .width)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(from, forKey: .from)
            try c.encode(name, forKey: .name)
            try c.encode(slot, forKey: .slot)
            try c.encodeIfPresent(version, forKey: .version)
            try c.encode(width, forKey: .width)
        }
    }

    public struct FileFind: Codable, Sendable, Hashable {
        public var query: String
        public var slot: String

        public init(query: String, slot: String) {
            self.query = query
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case query
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            query = try c.decode(String.self, forKey: .query)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(query, forKey: .query)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct FileRead: Codable, Sendable, Hashable {
        public var path: String
        public var slot: String

        public init(path: String, slot: String) {
            self.path = path
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case path
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            path = try c.decode(String.self, forKey: .path)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(path, forKey: .path)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct StepOutput: Codable, Sendable, Hashable {
        public var slot: String
        public var toolUseId: String

        public init(slot: String, toolUseId: String) {
            self.slot = slot
            self.toolUseId = toolUseId
        }

        enum CodingKeys: String, CodingKey {
            case slot
            case toolUseId = "tool_use_id"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
            toolUseId = try c.decode(String.self, forKey: .toolUseId)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
            try c.encode(toolUseId, forKey: .toolUseId)
        }
    }

    public struct Shell: Codable, Sendable, Hashable {
        public var command: String
        public var id: String
        public var slot: String

        public init(command: String, id: String, slot: String) {
            self.command = command
            self.id = id
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case command
            case id
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            command = try c.decode(String.self, forKey: .command)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(command, forKey: .command)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct ShellInput: Codable, Sendable, Hashable {
        public var id: String
        public var slot: String
        public var text: String

        public init(id: String, slot: String, text: String) {
            self.id = id
            self.slot = slot
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case id
            case slot
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
            try c.encode(text, forKey: .text)
        }
    }

    public struct ShellStop: Codable, Sendable, Hashable {
        public var id: String
        public var slot: String

        public init(id: String, slot: String) {
            self.id = id
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case id
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct StorageClear: Codable, Sendable, Hashable {
        public var ids: [String]

        public init(ids: [String]) {
            self.ids = ids
        }

        enum CodingKeys: String, CodingKey {
            case ids
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            ids = try c.decode([String].self, forKey: .ids)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(ids, forKey: .ids)
        }
    }

    public struct Todos: Codable, Sendable, Hashable {
        public var project: String

        public init(project: String) {
            self.project = project
        }

        enum CodingKeys: String, CodingKey {
            case project
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            project = try c.decode(String.self, forKey: .project)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(project, forKey: .project)
        }
    }

    public struct TodoEdit: Codable, Sendable, Hashable {
        public var edit: RemoteTodoEdit
        public var project: String

        public init(edit: RemoteTodoEdit, project: String) {
            self.edit = edit
            self.project = project
        }

        enum CodingKeys: String, CodingKey {
            case edit
            case project
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            edit = try c.decode(RemoteTodoEdit.self, forKey: .edit)
            project = try c.decode(String.self, forKey: .project)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(edit, forKey: .edit)
            try c.encode(project, forKey: .project)
        }
    }

    public struct PushToken: Codable, Sendable, Hashable {
        public var token: String

        public init(token: String) {
            self.token = token
        }

        enum CodingKeys: String, CodingKey {
            case token
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            token = try c.decode(String.self, forKey: .token)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(token, forKey: .token)
        }
    }

    public struct PushKey: Codable, Sendable, Hashable {
        public var key: String

        public init(key: String) {
            self.key = key
        }

        enum CodingKeys: String, CodingKey {
            case key
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(key, forKey: .key)
        }
    }

    public struct LiveActivity: Codable, Sendable, Hashable {
        public var card: RemoteLiveCard?
        public var startToken: String?

        public init(card: RemoteLiveCard? = nil, startToken: String? = nil) {
            self.card = card
            self.startToken = startToken
        }

        enum CodingKeys: String, CodingKey {
            case card
            case startToken = "start_token"
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            card = try c.decodeIfPresent(RemoteLiveCard.self, forKey: .card)
            startToken = try c.decodeIfPresent(String.self, forKey: .startToken)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(card, forKey: .card)
            try c.encodeIfPresent(startToken, forKey: .startToken)
        }
    }

    public struct DeskRoute: Codable, Sendable, Hashable {
        public var desk: String
        public var text: String

        public init(desk: String, text: String) {
            self.desk = desk
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case desk
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            desk = try c.decode(String.self, forKey: .desk)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(desk, forKey: .desk)
            try c.encode(text, forKey: .text)
        }
    }

    public struct DeskTalk: Codable, Sendable, Hashable {
        public var desk: String
        public var history: [RemoteDeskExchange]
        public var text: String

        public init(desk: String, history: [RemoteDeskExchange], text: String) {
            self.desk = desk
            self.history = history
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case desk
            case history
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            desk = try c.decode(String.self, forKey: .desk)
            history = try c.decode([RemoteDeskExchange].self, forKey: .history)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(desk, forKey: .desk)
            try c.encode(history, forKey: .history)
            try c.encode(text, forKey: .text)
        }
    }

    public struct DeskReply: Codable, Sendable, Hashable {
        public var after: Int
        public var desk: String
        public var slot: String
        public var text: String

        public init(after: Int, desk: String, slot: String, text: String) {
            self.after = after
            self.desk = desk
            self.slot = slot
            self.text = text
        }

        enum CodingKeys: String, CodingKey {
            case after
            case desk
            case slot
            case text
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            after = try c.decode(Int.self, forKey: .after)
            desk = try c.decode(String.self, forKey: .desk)
            slot = try c.decode(String.self, forKey: .slot)
            text = try c.decode(String.self, forKey: .text)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(after, forKey: .after)
            try c.encode(desk, forKey: .desk)
            try c.encode(slot, forKey: .slot)
            try c.encode(text, forKey: .text)
        }
    }

    public struct SetSingle: Codable, Sendable, Hashable {
        public var project: String?

        public init(project: String? = nil) {
            self.project = project
        }

        enum CodingKeys: String, CodingKey {
            case project
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            project = try c.decodeIfPresent(String.self, forKey: .project)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encodeIfPresent(project, forKey: .project)
        }
    }

    public struct WorkStep: Codable, Sendable, Hashable {
        public var key: String
        public var sig: String

        public init(key: String, sig: String) {
            self.key = key
            self.sig = sig
        }

        enum CodingKeys: String, CodingKey {
            case key
            case sig
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            sig = try c.decode(String.self, forKey: .sig)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(key, forKey: .key)
            try c.encode(sig, forKey: .sig)
        }
    }

    public struct WebRun: Codable, Sendable, Hashable {
        public var id: String
        public var project: String?
        public var run: Bool

        public init(id: String, project: String? = nil, run: Bool) {
            self.id = id
            self.project = project
            self.run = run
        }

        enum CodingKeys: String, CodingKey {
            case id
            case project
            case run
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            project = try c.decodeIfPresent(String.self, forKey: .project)
            run = try c.decode(Bool.self, forKey: .run)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(id, forKey: .id)
            try c.encodeIfPresent(project, forKey: .project)
            try c.encode(run, forKey: .run)
        }
    }

    public struct Pulls: Codable, Sendable, Hashable {
        public var fresh: Bool
        public var slot: String

        public init(fresh: Bool = false, slot: String) {
            self.fresh = fresh
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case fresh
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            fresh = try c.decodeIfPresent(Bool.self, forKey: .fresh) ?? false
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(fresh, forKey: .fresh)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct PullStep: Codable, Sendable, Hashable {
        public var key: String
        public var slot: String

        public init(key: String, slot: String) {
            self.key = key
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case key
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(key, forKey: .key)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Dashboards: Codable, Sendable, Hashable {
        public var slot: String

        public init(slot: String) {
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct DashboardTrust: Codable, Sendable, Hashable {
        public var file: String
        public var hash: String
        public var slot: String

        public init(file: String, hash: String, slot: String) {
            self.file = file
            self.hash = hash
            self.slot = slot
        }

        enum CodingKeys: String, CodingKey {
            case file
            case hash
            case slot
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            file = try c.decode(String.self, forKey: .file)
            hash = try c.decode(String.self, forKey: .hash)
            slot = try c.decode(String.self, forKey: .slot)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(file, forKey: .file)
            try c.encode(hash, forKey: .hash)
            try c.encode(slot, forKey: .slot)
        }
    }

    public struct Ship: Codable, Sendable, Hashable {
        public var folder: String

        public init(folder: String) {
            self.folder = folder
        }

        enum CodingKeys: String, CodingKey {
            case folder
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            folder = try c.decode(String.self, forKey: .folder)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(folder, forKey: .folder)
        }
    }

    public struct ShipStart: Codable, Sendable, Hashable {
        public var action: String
        public var folder: String
        /// The one-time code Request::ShipPrepare gave for exactly this folder and token, for this phone, in the last two minutes.
        /// Used once: a start without a fresh one is refused, so an offer's token alone (which only describes the offer) starts nothing.
        public var nonce: String
        public var token: String
        public var which: String?

        public init(action: String, folder: String, nonce: String, token: String, which: String? = nil) {
            self.action = action
            self.folder = folder
            self.nonce = nonce
            self.token = token
            self.which = which
        }

        enum CodingKeys: String, CodingKey {
            case action
            case folder
            case nonce
            case token
            case which
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            action = try c.decode(String.self, forKey: .action)
            folder = try c.decode(String.self, forKey: .folder)
            nonce = try c.decode(String.self, forKey: .nonce)
            token = try c.decode(String.self, forKey: .token)
            which = try c.decodeIfPresent(String.self, forKey: .which)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(action, forKey: .action)
            try c.encode(folder, forKey: .folder)
            try c.encode(nonce, forKey: .nonce)
            try c.encode(token, forKey: .token)
            try c.encodeIfPresent(which, forKey: .which)
        }
    }

    public struct ShipPrepare: Codable, Sendable, Hashable {
        public var folder: String
        public var token: String

        public init(folder: String, token: String) {
            self.folder = folder
            self.token = token
        }

        enum CodingKeys: String, CodingKey {
            case folder
            case token
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            folder = try c.decode(String.self, forKey: .folder)
            token = try c.decode(String.self, forKey: .token)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(folder, forKey: .folder)
            try c.encode(token, forKey: .token)
        }
    }

    public struct ShipStop: Codable, Sendable, Hashable {
        public var folder: String

        public init(folder: String) {
            self.folder = folder
        }

        enum CodingKeys: String, CodingKey {
            case folder
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            folder = try c.decode(String.self, forKey: .folder)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(folder, forKey: .folder)
        }
    }

    public struct ShipLive: Codable, Sendable, Hashable {
        public var folder: String
        public var token: String?

        public init(folder: String, token: String? = nil) {
            self.folder = folder
            self.token = token
        }

        enum CodingKeys: String, CodingKey {
            case folder
            case token
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            folder = try c.decode(String.self, forKey: .folder)
            token = try c.decodeIfPresent(String.self, forKey: .token)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(folder, forKey: .folder)
            try c.encodeIfPresent(token, forKey: .token)
        }
    }

    public struct InsightsPayload: Codable, Sendable, Hashable {
        public var range: InsightsRange

        public init(range: InsightsRange) {
            self.range = range
        }

        enum CodingKeys: String, CodingKey {
            case range
        }

        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            range = try c.decode(InsightsRange.self, forKey: .range)
        }

        public func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode(range, forKey: .range)
        }
    }

    private enum TagKey: String, CodingKey {
        case tag = "op"
    }

    public init(from decoder: Decoder) throws {
        let tag = try decoder.container(keyedBy: TagKey.self).decode(String.self, forKey: .tag)
        switch tag {
        case "list_chats": self = .listChats
        case "list_waiting": self = .listWaiting
        case "subscribe": self = .subscribe(try Subscribe(from: decoder))
        case "earlier": self = .earlier(try Earlier(from: decoder))
        case "unsubscribe": self = .unsubscribe(try Unsubscribe(from: decoder))
        case "send": self = .send(try Send(from: decoder))
        case "interrupt": self = .interrupt(try Interrupt(from: decoder))
        case "answer": self = .answer(try Answer(from: decoder))
        case "wake": self = .wake(try Wake(from: decoder))
        case "permission_image": self = .permissionImage(try PermissionImage(from: decoder))
        case "message_picture": self = .messagePicture(try MessagePicture(from: decoder))
        case "tweak_set": self = .tweakSet(try TweakSet(from: decoder))
        case "tweak_replay": self = .tweakReplay(try TweakReplay(from: decoder))
        case "tweak_preview": self = .tweakPreview(try TweakPreview(from: decoder))
        case "close": self = .close(try Close(from: decoder))
        case "close_check": self = .closeCheck(try CloseCheck(from: decoder))
        case "rename": self = .rename(try Rename(from: decoder))
        case "start_coordinator": self = .startCoordinator(try StartCoordinator(from: decoder))
        case "start_suggested_thread": self = .startSuggestedThread(try StartSuggestedThread(from: decoder))
        case "dismiss_suggested_thread": self = .dismissSuggestedThread(try DismissSuggestedThread(from: decoder))
        case "resolve_thread": self = .resolveThread(try ResolveThread(from: decoder))
        case "thread_story": self = .threadStory(try ThreadStory(from: decoder))
        case "thread_picture": self = .threadPicture(try ThreadPicture(from: decoder))
        case "approve_thread_merge": self = .approveThreadMerge(try ApproveThreadMerge(from: decoder))
        case "set_answer_approvals": self = .setAnswerApprovals(try SetAnswerApprovals(from: decoder))
        case "projects": self = .projects
        case "new_chat": self = .newChat(try NewChat(from: decoder))
        case "controls": self = .controls
        case "conversation_settings": self = .conversationSettings(try ConversationSettings(from: decoder))
        case "conversation_action": self = .conversationAction(try ConversationAction(from: decoder))
        case "set_permissions": self = .setPermissions(try SetPermissions(from: decoder))
        case "set_preset": self = .setPreset(try SetPreset(from: decoder))
        case "set_account": self = .setAccount(try SetAccount(from: decoder))
        case "continue_auto_turns": self = .continueAutoTurns(try ContinueAutoTurns(from: decoder))
        case "set_highlights": self = .setHighlights(try SetHighlights(from: decoder))
        case "set_workflow": self = .setWorkflow(try SetWorkflow(from: decoder))
        case "suggest": self = .suggest(try Suggest(from: decoder))
        case "cruise": self = .cruise(try Cruise(from: decoder))
        case "diff": self = .diff(try Diff(from: decoder))
        case "changes": self = .changes(try Changes(from: decoder))
        case "review_diff": self = .reviewDiff(try ReviewDiff(from: decoder))
        case "artifacts": self = .artifacts(try Artifacts(from: decoder))
        case "artifact_read": self = .artifactRead(try ArtifactRead(from: decoder))
        case "artifact_piece": self = .artifactPiece(try ArtifactPiece(from: decoder))
        case "artifact_picture": self = .artifactPicture(try ArtifactPicture(from: decoder))
        case "file_find": self = .fileFind(try FileFind(from: decoder))
        case "file_read": self = .fileRead(try FileRead(from: decoder))
        case "step_output": self = .stepOutput(try StepOutput(from: decoder))
        case "shell": self = .shell(try Shell(from: decoder))
        case "shell_input": self = .shellInput(try ShellInput(from: decoder))
        case "shell_stop": self = .shellStop(try ShellStop(from: decoder))
        case "pair_offer": self = .pairOffer
        case "storage": self = .storage
        case "storage_scan": self = .storageScan
        case "storage_clear": self = .storageClear(try StorageClear(from: decoder))
        case "todos": self = .todos(try Todos(from: decoder))
        case "todo_edit": self = .todoEdit(try TodoEdit(from: decoder))
        case "push_token": self = .pushToken(try PushToken(from: decoder))
        case "push_key": self = .pushKey(try PushKey(from: decoder))
        case "live_activity": self = .liveActivity(try LiveActivity(from: decoder))
        case "desk": self = .desk
        case "desk_route": self = .deskRoute(try DeskRoute(from: decoder))
        case "desk_talk": self = .deskTalk(try DeskTalk(from: decoder))
        case "desk_reply": self = .deskReply(try DeskReply(from: decoder))
        case "set_single": self = .setSingle(try SetSingle(from: decoder))
        case "work": self = .work
        case "work_step": self = .workStep(try WorkStep(from: decoder))
        case "work_refresh": self = .workRefresh
        case "web_cards": self = .webCards
        case "web_run": self = .webRun(try WebRun(from: decoder))
        case "pulls": self = .pulls(try Pulls(from: decoder))
        case "pull_step": self = .pullStep(try PullStep(from: decoder))
        case "dashboards": self = .dashboards(try Dashboards(from: decoder))
        case "dashboard_trust": self = .dashboardTrust(try DashboardTrust(from: decoder))
        case "ship": self = .ship(try Ship(from: decoder))
        case "ship_start": self = .shipStart(try ShipStart(from: decoder))
        case "ship_prepare": self = .shipPrepare(try ShipPrepare(from: decoder))
        case "ship_stop": self = .shipStop(try ShipStop(from: decoder))
        case "ship_live": self = .shipLive(try ShipLive(from: decoder))
        case "insights": self = .insights(try InsightsPayload(from: decoder))
        default: self = .unknown(tag)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: TagKey.self)
        switch self {
        case .listChats:
            try c.encode("list_chats", forKey: .tag)
        case .listWaiting:
            try c.encode("list_waiting", forKey: .tag)
        case let .subscribe(payload):
            try c.encode("subscribe", forKey: .tag)
            try payload.encode(to: encoder)
        case let .earlier(payload):
            try c.encode("earlier", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unsubscribe(payload):
            try c.encode("unsubscribe", forKey: .tag)
            try payload.encode(to: encoder)
        case let .send(payload):
            try c.encode("send", forKey: .tag)
            try payload.encode(to: encoder)
        case let .interrupt(payload):
            try c.encode("interrupt", forKey: .tag)
            try payload.encode(to: encoder)
        case let .answer(payload):
            try c.encode("answer", forKey: .tag)
            try payload.encode(to: encoder)
        case let .wake(payload):
            try c.encode("wake", forKey: .tag)
            try payload.encode(to: encoder)
        case let .permissionImage(payload):
            try c.encode("permission_image", forKey: .tag)
            try payload.encode(to: encoder)
        case let .messagePicture(payload):
            try c.encode("message_picture", forKey: .tag)
            try payload.encode(to: encoder)
        case let .tweakSet(payload):
            try c.encode("tweak_set", forKey: .tag)
            try payload.encode(to: encoder)
        case let .tweakReplay(payload):
            try c.encode("tweak_replay", forKey: .tag)
            try payload.encode(to: encoder)
        case let .tweakPreview(payload):
            try c.encode("tweak_preview", forKey: .tag)
            try payload.encode(to: encoder)
        case let .close(payload):
            try c.encode("close", forKey: .tag)
            try payload.encode(to: encoder)
        case let .closeCheck(payload):
            try c.encode("close_check", forKey: .tag)
            try payload.encode(to: encoder)
        case let .rename(payload):
            try c.encode("rename", forKey: .tag)
            try payload.encode(to: encoder)
        case let .startCoordinator(payload):
            try c.encode("start_coordinator", forKey: .tag)
            try payload.encode(to: encoder)
        case let .startSuggestedThread(payload):
            try c.encode("start_suggested_thread", forKey: .tag)
            try payload.encode(to: encoder)
        case let .dismissSuggestedThread(payload):
            try c.encode("dismiss_suggested_thread", forKey: .tag)
            try payload.encode(to: encoder)
        case let .resolveThread(payload):
            try c.encode("resolve_thread", forKey: .tag)
            try payload.encode(to: encoder)
        case let .threadStory(payload):
            try c.encode("thread_story", forKey: .tag)
            try payload.encode(to: encoder)
        case let .threadPicture(payload):
            try c.encode("thread_picture", forKey: .tag)
            try payload.encode(to: encoder)
        case let .approveThreadMerge(payload):
            try c.encode("approve_thread_merge", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setAnswerApprovals(payload):
            try c.encode("set_answer_approvals", forKey: .tag)
            try payload.encode(to: encoder)
        case .projects:
            try c.encode("projects", forKey: .tag)
        case let .newChat(payload):
            try c.encode("new_chat", forKey: .tag)
            try payload.encode(to: encoder)
        case .controls:
            try c.encode("controls", forKey: .tag)
        case let .conversationSettings(payload):
            try c.encode("conversation_settings", forKey: .tag)
            try payload.encode(to: encoder)
        case let .conversationAction(payload):
            try c.encode("conversation_action", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setPermissions(payload):
            try c.encode("set_permissions", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setPreset(payload):
            try c.encode("set_preset", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setAccount(payload):
            try c.encode("set_account", forKey: .tag)
            try payload.encode(to: encoder)
        case let .continueAutoTurns(payload):
            try c.encode("continue_auto_turns", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setHighlights(payload):
            try c.encode("set_highlights", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setWorkflow(payload):
            try c.encode("set_workflow", forKey: .tag)
            try payload.encode(to: encoder)
        case let .suggest(payload):
            try c.encode("suggest", forKey: .tag)
            try payload.encode(to: encoder)
        case let .cruise(payload):
            try c.encode("cruise", forKey: .tag)
            try payload.encode(to: encoder)
        case let .diff(payload):
            try c.encode("diff", forKey: .tag)
            try payload.encode(to: encoder)
        case let .changes(payload):
            try c.encode("changes", forKey: .tag)
            try payload.encode(to: encoder)
        case let .reviewDiff(payload):
            try c.encode("review_diff", forKey: .tag)
            try payload.encode(to: encoder)
        case let .artifacts(payload):
            try c.encode("artifacts", forKey: .tag)
            try payload.encode(to: encoder)
        case let .artifactRead(payload):
            try c.encode("artifact_read", forKey: .tag)
            try payload.encode(to: encoder)
        case let .artifactPiece(payload):
            try c.encode("artifact_piece", forKey: .tag)
            try payload.encode(to: encoder)
        case let .artifactPicture(payload):
            try c.encode("artifact_picture", forKey: .tag)
            try payload.encode(to: encoder)
        case let .fileFind(payload):
            try c.encode("file_find", forKey: .tag)
            try payload.encode(to: encoder)
        case let .fileRead(payload):
            try c.encode("file_read", forKey: .tag)
            try payload.encode(to: encoder)
        case let .stepOutput(payload):
            try c.encode("step_output", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shell(payload):
            try c.encode("shell", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellInput(payload):
            try c.encode("shell_input", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shellStop(payload):
            try c.encode("shell_stop", forKey: .tag)
            try payload.encode(to: encoder)
        case .pairOffer:
            try c.encode("pair_offer", forKey: .tag)
        case .storage:
            try c.encode("storage", forKey: .tag)
        case .storageScan:
            try c.encode("storage_scan", forKey: .tag)
        case let .storageClear(payload):
            try c.encode("storage_clear", forKey: .tag)
            try payload.encode(to: encoder)
        case let .todos(payload):
            try c.encode("todos", forKey: .tag)
            try payload.encode(to: encoder)
        case let .todoEdit(payload):
            try c.encode("todo_edit", forKey: .tag)
            try payload.encode(to: encoder)
        case let .pushToken(payload):
            try c.encode("push_token", forKey: .tag)
            try payload.encode(to: encoder)
        case let .pushKey(payload):
            try c.encode("push_key", forKey: .tag)
            try payload.encode(to: encoder)
        case let .liveActivity(payload):
            try c.encode("live_activity", forKey: .tag)
            try payload.encode(to: encoder)
        case .desk:
            try c.encode("desk", forKey: .tag)
        case let .deskRoute(payload):
            try c.encode("desk_route", forKey: .tag)
            try payload.encode(to: encoder)
        case let .deskTalk(payload):
            try c.encode("desk_talk", forKey: .tag)
            try payload.encode(to: encoder)
        case let .deskReply(payload):
            try c.encode("desk_reply", forKey: .tag)
            try payload.encode(to: encoder)
        case let .setSingle(payload):
            try c.encode("set_single", forKey: .tag)
            try payload.encode(to: encoder)
        case .work:
            try c.encode("work", forKey: .tag)
        case let .workStep(payload):
            try c.encode("work_step", forKey: .tag)
            try payload.encode(to: encoder)
        case .workRefresh:
            try c.encode("work_refresh", forKey: .tag)
        case .webCards:
            try c.encode("web_cards", forKey: .tag)
        case let .webRun(payload):
            try c.encode("web_run", forKey: .tag)
            try payload.encode(to: encoder)
        case let .pulls(payload):
            try c.encode("pulls", forKey: .tag)
            try payload.encode(to: encoder)
        case let .pullStep(payload):
            try c.encode("pull_step", forKey: .tag)
            try payload.encode(to: encoder)
        case let .dashboards(payload):
            try c.encode("dashboards", forKey: .tag)
            try payload.encode(to: encoder)
        case let .dashboardTrust(payload):
            try c.encode("dashboard_trust", forKey: .tag)
            try payload.encode(to: encoder)
        case let .ship(payload):
            try c.encode("ship", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shipStart(payload):
            try c.encode("ship_start", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shipPrepare(payload):
            try c.encode("ship_prepare", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shipStop(payload):
            try c.encode("ship_stop", forKey: .tag)
            try payload.encode(to: encoder)
        case let .shipLive(payload):
            try c.encode("ship_live", forKey: .tag)
            try payload.encode(to: encoder)
        case let .insights(payload):
            try c.encode("insights", forKey: .tag)
            try payload.encode(to: encoder)
        case let .unknown(tag):
            try c.encode(tag, forKey: .tag)
        }
    }
}
