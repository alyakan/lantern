// Small line icons in one stroke style (1.3px, currentColor) so the chrome reads as one set.
const base = { fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

// A speech bubble with a small one beside it: a question on the side.
export const SideChatIcon = () => (
  <svg width="14" height="13" viewBox="0 0 15 14" {...base}>
    <path d="M1 2.4c0-.77.63-1.4 1.4-1.4h6.2c.77 0 1.4.63 1.4 1.4v3.7c0 .77-.63 1.4-1.4 1.4H5.2L2.8 9.4V7.5h-.4C1.63 7.5 1 6.87 1 6.1z" />
    <path d="M12 5.2h.6c.77 0 1.4.63 1.4 1.4v3.2c0 .77-.63 1.4-1.4 1.4h-.2v1.6l-2-1.6H7.4c-.43 0-.82-.2-1.07-.5" />
  </svg>
);

export const FolderIcon = () => (
  <svg width="14" height="12" viewBox="0 0 15 12" {...base}>
    <path d="M1 2.2c0-.66.54-1.2 1.2-1.2h3.3l1.4 1.6h5.9c.66 0 1.2.54 1.2 1.2v6.5c0 .66-.54 1.2-1.2 1.2H2.2c-.66 0-1.2-.54-1.2-1.2z" />
  </svg>
);

// Xcode-style "show/hide inspector" glyph: a window with its right-hand pane marked.
export const PaneIcon = () => (
  <svg width="15" height="13" viewBox="0 0 16 14" {...base}>
    <rect x="0.65" y="0.65" width="14.7" height="12.7" rx="2.5" />
    <line x1="10" y1="1" x2="10" y2="13" />
  </svg>
);

export const ShieldIcon = () => (
  <svg width="12" height="13" viewBox="0 0 12 13" {...base}>
    <path d="M6 1 1.5 2.8v3.4c0 2.8 1.9 4.9 4.5 5.8 2.6-.9 4.5-3 4.5-5.8V2.8z" />
  </svg>
);

export const BoltIcon = () => (
  <svg width="11" height="13" viewBox="0 0 11 13" {...base}>
    <path d="M6.5 1 1.5 7.2h4L4.5 12l5-6.2h-4z" />
  </svg>
);

export const SparkIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    {/* A four-point sparkle and a small one beside it (not radiating lines, which read as a loading spinner). */}
    <path d="M5.3 3Q5.9 6.7 9.8 7.3Q5.9 7.9 5.3 11.3Q4.7 7.9 0.8 7.3Q4.7 6.7 5.3 3Z" />
    <path d="M9.6 1Q9.8 2.1 11 2.3Q9.8 2.5 9.6 3.6Q9.4 2.5 8.2 2.3Q9.4 2.1 9.6 1Z" />
  </svg>
);

export const BranchIcon = () => (
  <svg width="11" height="13" viewBox="0 0 11 13" {...base}>
    <circle cx="2.5" cy="2.5" r="1.5" />
    <circle cx="2.5" cy="10.5" r="1.5" />
    <circle cx="8.5" cy="4.5" r="1.5" />
    <path d="M2.5 4v5M8.5 6c0 2-2 2.5-6 3" />
  </svg>
);

// A pull request: two branch ends, the arrow from one going over to the other.
export const PullIcon = () => (
  <svg width="12" height="13" viewBox="0 0 12 13" {...base}>
    <circle cx="2.5" cy="2.5" r="1.5" />
    <circle cx="2.5" cy="10.5" r="1.5" />
    <circle cx="9.5" cy="10.5" r="1.5" />
    <path d="M2.5 4v5M9.5 9V5c0-1.1-.9-2-2-2H5.5M7 1.5 5.5 3 7 4.5" />
  </svg>
);

// A stack: three pull requests, one on another.
export const StackIcon = () => (
  <svg width="12" height="13" viewBox="0 0 12 13" {...base}>
    <path d="M6 1.5 11 4 6 6.5 1 4Z" />
    <path d="M1 6.5 6 9l5-2.5M1 9l5 2.5L11 9" />
  </svg>
);

// A speech bubble: comments.
export const CommentIcon = () => (
  <svg width="13" height="12" viewBox="0 0 13 12" {...base}>
    <path d="M2.5 1.5h8c.6 0 1 .4 1 1v5c0 .6-.4 1-1 1H6.5L3.5 11V8.5h-1c-.6 0-1-.4-1-1v-5c0-.6.4-1 1-1Z" />
  </svg>
);

export const PlusIcon = () => (
  <svg width="13" height="13" viewBox="0 0 13 13" {...base}>
    <path d="M6.5 2v9M2 6.5h9" />
  </svg>
);

export const ClockIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="7" cy="7" r="5.6" />
    <path d="M7 4v3.2l2.1 1.3" />
  </svg>
);

// A target: one project at a time.
export const FocusIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="7" cy="7" r="5.6" />
    <circle cx="7" cy="7" r="2.4" />
  </svg>
);

export const ArrowUpIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base} strokeWidth={1.6}>
    <path d="M6 10V2M2.5 5.5 6 2l3.5 3.5" />
  </svg>
);

// Debug: a small bug.
export const BugIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <path d="M4 3.2a2 2 0 0 1 4 0M3.4 4.4h5.2v2.8a2.6 2.6 0 0 1-5.2 0zM6 4.4V10M1.5 5.2l1.9.6M10.5 5.2l-1.9.6M1.5 8.6l1.9-.5M10.5 8.6l-1.9-.5" />
  </svg>
);

// A document with a folded corner, like the file icons in Xcode's jump bar.
export const DocIcon = () => (
  <svg width="11" height="13" viewBox="0 0 11 13" {...base}>
    <path d="M1.5 1.8c0-.44.36-.8.8-.8h4.2l3 3v7.2c0 .44-.36.8-.8.8H2.3a.8.8 0 0 1-.8-.8z" />
    <path d="M6.5 1v3h3" />
  </svg>
);

// An open folder, for expanded folders in the file tree.
export const FolderOpenIcon = () => (
  <svg width="14" height="12" viewBox="0 0 15 12" {...base}>
    <path d="M1 9.8V2.2c0-.66.54-1.2 1.2-1.2h3.3l1.4 1.6h4.7c.66 0 1.2.54 1.2 1.2v.9" />
    <path d="M1 9.8 2.9 5.3c.18-.43.6-.7 1.06-.7h9.4c.58 0 .98.6.75 1.14l-1.8 4.3c-.18.43-.6.71-1.07.71H2.2c-.66 0-1.2-.54-1.2-1.2z" />
  </svg>
);

// Glyphs for the toast shown when a turn ends.
export const HudCheckIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base} strokeWidth={1.7}>
    <path d="M3 7.4 5.8 10.2 11 4" />
  </svg>
);

export const HudStopIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base} strokeWidth={1.5}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
  </svg>
);

export const HudFailIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base} strokeWidth={1.7}>
    <path d="M4 4l6 6M10 4 4 10" />
  </svg>
);

// A circled cross: steps that failed, in the title bar.
export const FailIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <circle cx="6" cy="6" r="5" />
    <path d="M4.2 4.2l3.6 3.6M7.8 4.2 4.2 7.8" />
  </svg>
);

// A raised hand: chats waiting for your answer, in the title bar.
export const WaitIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <circle cx="6" cy="6" r="5" />
    <path d="M6 3.4v3M6 8.4v.2" />
  </svg>
);

// Step by step: three stacked pages.
export const StepsIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <rect x="1.5" y="3.5" width="6" height="7" rx="1" />
    <path d="M4 1.5h5.5a1 1 0 0 1 1 1V8" />
  </svg>
);

// A ready update: a circular arrow, restart to take it.
// An arrow turning back: putting changes back as they were.
export const RevertIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <path d="M1.8 6a4.2 4.2 0 1 0 1.3-3" />
    <path d="M2.6 1v2.2h2.2" />
  </svg>
);

export const RestartIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <path d="M10.2 6a4.2 4.2 0 1 1-1.3-3" />
    <path d="M9.4 1v2.2H7.2" />
  </svg>
);

export const InfoIcon = () => (
  <svg width="13" height="13" viewBox="0 0 13 13" {...base}>
    <circle cx="6.5" cy="6.5" r="5.6" />
    <line x1="6.5" y1="5.8" x2="6.5" y2="9.4" />
    <circle cx="6.5" cy="3.9" r="0.35" fill="currentColor" />
  </svg>
);

// Step by step's flavours (Debug has BugIcon). Build: a hammer.
export const BuildIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <path d="M6.6 5.4 1.8 10.2" />
    <path d="M4.6 2.3 6.2 1h2.2l2.1 2.1-1.6 1.6-1.4-1.4-1.3 1.3L4.6 2.9z" />
  </svg>
);

// Learn: an open book.
export const LearnIcon = () => (
  <svg width="13" height="12" viewBox="0 0 13 12" {...base}>
    <path d="M6.5 2.6C5.3 1.7 3.6 1.3 1.2 1.4v7.8c2.4-.1 4.1.3 5.3 1.2 1.2-.9 2.9-1.3 5.3-1.2V1.4c-2.4-.1-4.1.3-5.3 1.2z" />
    <line x1="6.5" y1="2.6" x2="6.5" y2="10.4" />
  </svg>
);

// Review: a magnifier over lines.
export const ReviewIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <circle cx="5.2" cy="5.2" r="3.7" />
    <line x1="7.9" y1="7.9" x2="10.8" y2="10.8" />
    <line x1="3.6" y1="4.4" x2="6.8" y2="4.4" />
    <line x1="3.6" y1="6" x2="5.8" y2="6" />
  </svg>
);

// Architecture: three boxes joined by lines.
export const ArchitectureIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" {...base}>
    <rect x="4.2" y="0.9" width="3.6" height="3" rx="0.8" />
    <rect x="0.9" y="8.1" width="3.6" height="3" rx="0.8" />
    <rect x="7.5" y="8.1" width="3.6" height="3" rx="0.8" />
    <path d="M6 3.9v2M2.7 8.1v-2.1h6.6v2.1" />
  </svg>
);



export const ChevronIcon = ({ up = false }: { up?: boolean }) => (
  <svg width="11" height="11" viewBox="0 0 11 11" {...base}>
    <path d={up ? "M2.2 6.8 5.5 3.5l3.3 3.3" : "M2.2 4.2 5.5 7.5l3.3-3.3"} />
  </svg>
);

// A cog: Settings.
export const GearIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="7" cy="7" r="2" />
    <path d="M7 1.2v1.6M7 11.2v1.6M1.2 7h1.6M11.2 7h1.6M2.9 2.9l1.15 1.15M9.95 9.95l1.15 1.15M2.9 11.1l1.15-1.15M9.95 4.05l1.15-1.15" />
    <circle cx="7" cy="7" r="4.2" />
  </svg>
);

// A disk drive: Storage.
export const DiskIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M2.2 8.2 3.6 2.6c.1-.5.5-.8 1-.8h4.8c.5 0 .9.3 1 .8l1.4 5.6" />
    <rect x="1.2" y="8.2" width="11.6" height="3.8" rx="1.2" />
    <circle cx="10.2" cy="10.1" r=".5" fill="currentColor" />
  </svg>
);

// Three bars of a chart: Insights.
export const ChartIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M2.5 12V7.5M7 12V2.5M11.5 12V5.5M1.5 12.2h11" />
  </svg>
);

// Xcode's "show/hide navigator": a window with its left-hand pane marked.
export const SidebarIcon = () => (
  <svg width="15" height="13" viewBox="0 0 16 14" {...base}>
    <rect x="0.65" y="0.65" width="14.7" height="12.7" rx="2.5" />
    <line x1="6" y1="1" x2="6" y2="13" />
  </svg>
);

// A tray with a notch: what is waiting for you.
export const InboxIcon = () => (
  <svg width="15" height="13" viewBox="0 0 16 14" {...base}>
    <path d="M1.2 8.6 3.4 2.2c.15-.5.6-.8 1.1-.8h7c.5 0 .95.3 1.1.8l2.2 6.4v2.6c0 .66-.54 1.2-1.2 1.2H2.4c-.66 0-1.2-.54-1.2-1.2z" />
    <path d="M1.2 8.6h3.6c.3 1.2 1.1 1.9 3.2 1.9s2.9-.7 3.2-1.9h3.6" />
  </svg>
);

// A diamond: a team, in the sidebar.
export const TeamIcon = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" {...base}>
    <path d="M5.5 1 10 5.5 5.5 10 1 5.5z" />
  </svg>
);

// A pushpin: a pinned chat.
export const PinIcon = () => (
  <svg width="10" height="11" viewBox="0 0 10 11" {...base}>
    <path d="M3.2 1h3.6l-.5 3 1.7 1.7H2L3.7 4zM5 5.7V10" />
  </svg>
);

// A hub with three spokes: the project's coordinator, which hands work out to threads.
export const HubIcon = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" {...base}>
    <circle cx="5.5" cy="5.5" r="1.6" />
    <path d="M5.5 3.9V1.3M4.1 6.3 1.9 7.6M6.9 6.3l2.2 1.3" />
    <circle cx="5.5" cy="1.2" r=".6" />
    <circle cx="1.6" cy="7.8" r=".6" />
    <circle cx="9.4" cy="7.8" r=".6" />
  </svg>
);

// A note with a few lines on it: the project has notes every new chat starts with.
export const NoteIcon = () => (
  <svg width="10" height="11" viewBox="0 0 10 11" {...base}>
    <path d="M1.6 1h6.8c.33 0 .6.27.6.6v8.8c0 .33-.27.6-.6.6H1.6a.6.6 0 0 1-.6-.6V1.6c0-.33.27-.6.6-.6zM3 3.7h4M3 5.6h4M3 7.5h2.4" />
  </svg>
);

export const PlayIcon = () => (
  <svg width="10" height="11" viewBox="0 0 10 11" {...base}>
    <path d="M2 1.2v8.6L8.6 5.5z" />
  </svg>
);

// An arrow pointing left: Back to the previous chat.
export const BackIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M12 7H2.5M6.5 2.8 2.3 7l4.2 4.2" />
  </svg>
);

// A download arrow: the Updates page in Settings.
export const DownloadIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M7 1.8v7.4M4 6.4l3 3 3-3M2 12.2h10" />
  </svg>
);

// A chain link: the Hooks page (prompts run around a message).
export const LinkIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M5.6 8.4l2.8-2.8" />
    <path d="M4.6 9.4a2.2 2.2 0 0 1 0-3.1l1.3-1.3M9.4 4.6a2.2 2.2 0 0 1 0 3.1L8.1 9" />
  </svg>
);

// Two stacked server bays: MCP servers.
export const ServerIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <rect x="2" y="2.2" width="10" height="4" rx="1" />
    <rect x="2" y="7.8" width="10" height="4" rx="1" />
    <path d="M4.2 4.2h.01M4.2 9.8h.01" />
  </svg>
);

// A globe: an endpoint of your own.
export const GlobeIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="7" cy="7" r="5" />
    <path d="M2 7h10M7 2c1.8 1.8 1.8 8.2 0 10M7 2c-1.8 1.8-1.8 8.2 0 10" />
  </svg>
);

// A hexagon: Linear.
export const HexIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M7 1.6l4.7 2.7v5.4L7 12.4 2.3 9.7V4.3z" />
  </svg>
);

// A phone: Remote control.
export const PhoneIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <rect x="4.2" y="1.6" width="5.6" height="10.8" rx="1.4" />
    <path d="M6.2 3.4h1.6" />
  </svg>
);

// A key: the API keys a provider can run on.
export const KeyIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="4.9" cy="4.9" r="2.6" />
    <path d="M6.8 6.8 12 12M10.1 10.1l1.1-1.1M11.4 11.4l1-1" />
  </svg>
);

// A sun: Appearance.
export const SunIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <circle cx="7" cy="7" r="2.6" />
    <path d="M7 1.2v1.6M7 11.2v1.6M1.2 7h1.6M11.2 7h1.6M2.9 2.9l1.1 1.1M10 10l1.1 1.1M11.1 2.9 10 4M4 10l-1.1 1.1" />
  </svg>
);

// A plug: the services Lantern talks to.
export const PlugIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M5.4 1.8v3.2M8.6 1.8v3.2M3.4 5h7.2v2.2a3.6 3.6 0 0 1-7.2 0Z" />
    <path d="M7 10.8v1.6" />
  </svg>
);

// Two stacked rows: the sidebar's Projects (every project, or only one).
export const ProjectsIcon = () => (
  <svg width="15" height="14" viewBox="0 0 15 14" {...base} strokeWidth={1.5}>
    <rect x="1" y="1" width="13" height="4.5" rx="1.6" />
    <rect x="1" y="8.5" width="13" height="4.5" rx="1.6" />
  </svg>
);

// A chevron pointing right, turned down (by its parent) when what it folds is open.
export const DisclosureIcon = () => (
  <svg width="8" height="12" viewBox="0 0 8 12" {...base} strokeWidth={1.8}>
    <path d="m2 2 4 4-4 4" />
  </svg>
);

// Two speech bubbles: the sidebar's list of chats.
export const ChatsIcon = () => (
  <svg width="16" height="15" viewBox="0 0 16 15" {...base}>
    <path d="M7 10.2H5.4L2.6 12.2V9.6A4.5 4.5 0 0 1 1 6.2C1 3.3 3.4 1 6.6 1c2.7 0 4.9 1.7 5.4 4.1" />
    <path d="M15 10.3a3.2 3.2 0 1 0-1.4 2.6l1.3.8-.4-1.7c.3-.5.5-1.1.5-1.7z" />
  </svg>
);

// A line with an entry at each stop: the sidebar's Timeline.
export const TimelineIcon = () => (
  <svg width="15" height="14" viewBox="0 0 15 14" {...base}>
    <circle cx="2.6" cy="2.6" r="1.5" />
    <circle cx="2.6" cy="11.4" r="1.5" />
    <path d="M2.6 4.1v5.8M7 2.6h7M7 7h4.6M7 11.4h7" />
  </svg>
);

// A box with its lid and sheets above it: Projects.
export const BoxIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" {...base}>
    <path d="M4.4 1.2h7.2M2.8 4.1h10.4M1.8 7h12.4l-.9 6.3c-.1.9-.8 1.5-1.7 1.5H4.4c-.9 0-1.6-.6-1.7-1.5z" />
  </svg>
);

// Three dots: what else a row can do.
export const MoreIcon = () => (
  <svg width="14" height="4" viewBox="0 0 14 4" aria-hidden>
    <circle cx="2" cy="2" r="1.25" fill="currentColor" />
    <circle cx="7" cy="2" r="1.25" fill="currentColor" />
    <circle cx="12" cy="2" r="1.25" fill="currentColor" />
  </svg>
);

// A cross, sized to a row: put away.
export const CrossIcon = () => (
  <svg width="11" height="11" viewBox="0 0 11 11" {...base}>
    <path d="m2 2 7 7M9 2 2 9" />
  </svg>
);

// Four squares, and three lines with a dot each: a page of cards, or a list.
export const GridIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <rect x="1.6" y="1.6" width="4.2" height="4.2" rx="1.1" />
    <rect x="8.2" y="1.6" width="4.2" height="4.2" rx="1.1" />
    <rect x="1.6" y="8.2" width="4.2" height="4.2" rx="1.1" />
    <rect x="8.2" y="8.2" width="4.2" height="4.2" rx="1.1" />
  </svg>
);
export const ListIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M5 2.8h7.4M5 7h7.4M5 11.2h7.4M1.9 2.8h.01M1.9 7h.01M1.9 11.2h.01" />
  </svg>
);

export const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 14 14" {...base}>
    <path d="M9.4 9.4 12.7 12.7M10.6 6A4.6 4.6 0 1 1 1.4 6a4.6 4.6 0 0 1 9.2 0Z" />
  </svg>
);

// A drum of data with an arrow coming down into it: gather an artifact's data again (Reload, a turning arrow, only reads the file).
export const DataIcon = () => (
  <svg width="15" height="15" viewBox="0 0 15 15" {...base}>
    <path d="M1.8 3.4c0-1 2-1.8 4.5-1.8s4.5.8 4.5 1.8-2 1.8-4.5 1.8-4.5-.8-4.5-1.8Z" />
    <path d="M1.8 3.4v7.4c0 1 1.9 1.8 4.3 1.8M10.8 3.4v2.2M1.8 7.1c0 1 1.9 1.8 4.3 1.8M11 7.8v5.4M8.8 11.1l2.2 2.2 2.2-2.2" />
  </svg>
);

// What an artifact is, where it has no picture of its own: a page, a picture, a diagram, a note.
export const PageKindIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" {...base}>
    <rect x="2" y="3" width="14" height="12" rx="2.2" />
    <path d="M2 6.8h14M4.6 4.95h.01M6.7 4.95h.01" />
  </svg>
);
export const PictureKindIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" {...base}>
    <rect x="2" y="3" width="14" height="12" rx="2.2" />
    <circle cx="6.2" cy="7" r="1.2" />
    <path d="m2.4 13.6 4-3.6 2.6 2.2 3.2-3.4 3.7 3.8" />
  </svg>
);
export const DiagramKindIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" {...base}>
    <rect x="6.4" y="2" width="5.2" height="4.2" rx="1.2" />
    <rect x="1.8" y="11.8" width="5.2" height="4.2" rx="1.2" />
    <rect x="11" y="11.8" width="5.2" height="4.2" rx="1.2" />
    <path d="M9 6.2V9M4.4 11.8V10c0-.55.45-1 1-1h7.2c.55 0 1 .45 1 1v1.8" />
  </svg>
);
export const NoteKindIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" {...base}>
    <path d="M3.4 3.6c0-.9.7-1.6 1.6-1.6h5.4l4.2 4.2v8.2c0 .9-.7 1.6-1.6 1.6H5c-.9 0-1.6-.7-1.6-1.6zM10.4 2v4.2h4.2M6.2 9.4h5.6M6.2 12.4h3.6" />
  </svg>
);
