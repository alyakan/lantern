import { useEffect, useRef, useState, type ReactNode } from "react";
import Svg, { Circle, Path } from "react-native-svg";
import { ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RemoteProject } from "../protocol/generated/RemoteProject";
import type { RemotePermissions } from "../protocol/generated/RemotePermissions";
import type { RemoteWorkflow } from "../protocol/generated/RemoteWorkflow";
import { useController, useSyncState } from "../shell/hooks";
import { useControls, useMacCan } from "../shell/useControls";
import { Button, Txt } from "../ui/components";
import { AboveKeyboard, useKeyboardUp } from "../ui/keyboard";
import { useListInput } from "../ui/useListInput";
import { FadeSlideIn, PressScale } from "../ui/motion";
import { Sheet, SheetPill } from "../ui/Sheet";
import { Bar, Pulse } from "../ui/skeleton";
import { RunItOnSheet } from "./RunItOnSheet";
import { radius, space, useColors } from "../ui/theme";
import { accountsOf, autoNote, MODES, noAutoOn, projectRun, projectRunLabel, providersOf, WORKFLOWS } from "../view/controls";
import { projectColorOf, projectTint } from "../view/home";
import { loadLastProject, loadNewChatPermissions, saveLastProject, saveNewChatPermissions } from "../prefs";
import { useAttachments } from "../ui/useAttachments";
import { useDictation } from "../ui/useDictation";
import { guessProject } from "../view/compose";
import { MicButton, PlusButton, SendButton, Thumbnails } from "./ChatParts";
import { PastedCards, PastedSheet } from "./PastedText";
import { pastedPart } from "../view/paste";
import { MarkupSheet } from "./MarkupSheet";
import type { PickedImage } from "../view/attachments";
import { newStartId, type Started } from "../shell/starting";

/** What the sheet starts from: a suggestion's draft, the project it names, or the chat it carries on. */
export interface Draft {
  text: string;
  project?: string;
  /** The project by its folder's name, when only that is known (a chat's): the sheet finds its folder in the Mac's list. */
  projectName?: string | null;
  continueChat?: { slot: string; title: string };
  /** Opened by holding the compose button: the microphone starts at once. */
  voice?: boolean;
}

export interface NewChatProps {
  /** The project to start in, by its folder's name (a chat's own project): picked once the Mac's list is here. */
  initialProjectName?: string | null;
  /** A draft to start from (a suggestion's), which the user may change. */
  initialText?: string;
  /** The project to start in (a suggestion's), when the Mac lists it. */
  initialProject?: string;
  /** Send the draft to this open chat instead of starting a new one (a suggestion to carry on). */
  continueChat?: { slot: string; title: string };
  /** Start listening at once (the compose button was held down). */
  listen?: boolean;
  onClose: () => void;
  /** Sent: the chat carried on (its slot), or a new chat asked of the Mac (its start's id), to open at once while the Mac starts it. */
  onStarted: (to: Started) => void;
}

/**
 * Starting a chat from the phone: which project, and what to start with. It starts on Ask unless Auto is chosen (and the
 * Mac lets phones use it), so Claude asks before it runs anything, and the questions come to this phone like any other.
 * Where it runs, then its model: the project's own, one of that provider's models (with an effort), or one of the presets (a model
 * for each role), as on the Mac. Only a project the user already works in on the Mac is
 * offered (the Mac decides, whatever is sent).
 */
export function NewChatSheet({ initialText = "", initialProject, initialProjectName, continueChat, listen = false, onClose, onStarted }: NewChatProps) {
  const colors = useColors();
  const { sync } = useController();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardUp();
  const { height: windowHeight } = useWindowDimensions();
  const [sheetHeight, setSheetHeight] = useState(0);
  // A project's colour is the one the Mac's sidebar gives it, known from a chat the Mac has open there.
  const { chats } = useSyncState();
  const colorOf = (name: string) => projectTint(projectColorOf(chats.find((c) => c.project === name)?.project_color), colors.plainTint).fg;
  const [projects, setProjects] = useState<RemoteProject[] | null>(null);
  const [project, setProject] = useState<string | null>(initialProject ?? null);
  const [text, setText] = useState(initialText);
  // Long pastes are held above the box as cards, as in the chat's box, and the one open to read.
  const [pasted, setPasted] = useState<{ id: string; text: string }[]>([]);
  const [readingPaste, setReadingPaste] = useState<string | null>(null);
  const hasWords = text.trim().length > 0 || pasted.length > 0;
  // What goes out: what was pasted first, then what was typed.
  const message = () => [...pasted.map((p) => p.text.trim()), text.trim()].filter(Boolean).join("\n\n");
  // Return after "1. item" starts "2. ", after "- item" starts "- ".
  const list = useListInput(text, setText);
  // Talking instead of typing, and photos to go with the first message (a Mac that takes them).
  const dictation = useDictation(text, setText);
  const attach = useAttachments();
  const canPhotos = useMacCan("newchatimages") && !continueChat;
  const [marking, setMarking] = useState<PickedImage | null>(null);
  useEffect(() => {
    if (listen) void dictation.start();
    // Once, as the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The project follows the words until one is picked by hand (or the sheet was opened on one): a project they name, else the one
  // this phone last started in, else the Mac's first.
  const byHand = useRef(!!initialProject || !!initialProjectName);
  const [last, setLast] = useState<string | null>(null);
  const [choosingProject, setChoosingProject] = useState(false);
  // What it runs on: Ask unless chosen, and the project's own models unless a preset is.
  const { supported, controls } = useControls();
  // Ask or Auto as the last chat was started with, from this phone (Ask until one was).
  const [permissions, setPermissions] = useState<RemotePermissions>("ask");
  const picked = useRef(false);
  useEffect(() => {
    let live = true;
    // (A choice made before it is read stands.)
    void loadNewChatPermissions().then((p) => live && !picked.current && setPermissions(p));
    return () => {
      live = false;
    };
  }, []);
  // A chat started: the sheet slides away first (iOS's own sheet stays up if it is just taken away), then the chat opens.
  const started = useRef<Started | null>(null);
  const closeSheet = useRef<(() => void) | null>(null);
  // Swiped away as it was sent: there is no sheet left to wait for, and the chat still opens.
  const gone = useRef(false);
  const finish = (to: Started) => {
    started.current = to;
    if (closeSheet.current && !gone.current) closeSheet.current();
    else onStarted(to);
  };
  const [preset, setPreset] = useState<string | null>(null);
  // Where it runs: the project's own unless chosen. A Mac with only Claude Code to offer (or an older one) offers no choice.
  const providers = providersOf(controls);
  const [provider, setProvider] = useState<string | null>(null);
  const chosen = providers.find((p) => p.id === provider) ?? null;
  // Its model: one of where it runs' models (a Mac that can take one), and the effort that model takes. A model and a preset are two
  // ways to say the same thing, so picking one lets go of the other.
  const canModel = useMacCan("newchatmodel");
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  // Where it runs, when the phone knows: the one chosen, or Claude Code when it is the only one (the project's own is the Mac's to know).
  const runsOn = chosen?.id ?? (providers.length === 0 || (providers.length === 1 && providers[0].id === "claude") ? "claude" : null);
  const models = (canModel && runsOn ? controls?.models?.find((m) => m.provider === runsOn)?.models : null) ?? [];
  const pickedModel = models.find((m) => m.value === model) ?? null;
  const pickModel = (value: string | null) => {
    setModel(value);
    setEffort(null);
    if (value) setPreset(null);
  };
  const pickPreset = (id: string | null) => {
    setPreset(id);
    if (id) {
      setModel(null);
      setEffort(null);
    }
  };
  const chooseProvider = (id: string | null) => {
    setProvider(id);
    // Another provider's models are its own.
    setModel(null);
    setEffort(null);
    // What the new one has none of is let go of, so a choice made for another provider is never sent to it (nor shown as if it were).
    const next = providers.find((p) => p.id === id);
    if (next && !next.auto) setPermissions("ask");
    if (next && !next.presets) setPreset(null);
  };
  // Which Claude account it runs on: the default login unless chosen. Only for a chat that is known to run on Claude Code (the project's
  // own provider is the Mac's to know), on a Mac that lists accounts.
  const canAccount = useMacCan("accounts");
  const accounts = canAccount && runsOn === "claude" ? accountsOf(controls) : [];
  const [account, setAccount] = useState<string | null>(null);
  const chosenAccount = accounts.find((a) => a.id === account) ?? null;
  const canFlow = useMacCan("workflow");
  const [workflow, setWorkflow] = useState<Exclude<RemoteWorkflow, "team">>("chat");
  // The options behind the line that says what it runs on.
  const [opened, setOpened] = useState(false);

  // Asking for the projects failed: said where the project goes, with Try again (which bumps `asks`).
  const [projectsProblem, setProjectsProblem] = useState<string | null>(null);
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    // Carrying on a chat needs no project.
    if (continueChat) return;
    let live = true;
    setProjectsProblem(null);
    sync.projects().then(
      (list) => {
        if (!live) return;
        // Listed by name so the list stays put; the one used last (the Mac's first) is still the one picked.
        setProjects([...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })));
        setProject((now) => (now && list.some((p) => p.id === now) ? now : (list.find((p) => p.name === initialProjectName)?.id ?? list[0]?.id ?? null)));
        if (initialProjectName && !list.some((p) => p.name === initialProjectName)) byHand.current = false;
      },
      (e: Error) => {
        if (!live) return;
        setProjectsProblem(e.message || "Couldn't reach your Mac.");
      },
    );
    return () => {
      live = false;
    };
  }, [sync, continueChat, asks]);

  useEffect(() => {
    let live = true;
    void loadLastProject().then((p) => live && setLast(p));
    return () => {
      live = false;
    };
  }, []);
  const guess = projects && !byHand.current ? guessProject(text, projects, last) : null;
  useEffect(() => {
    if (guess && guess.project.id !== project) setProject(guess.project.id);
  }, [guess?.project.id]);
  const guessed = !!guess?.guessed && guess.project.id === project;
  const pickProject = (id: string) => {
    byHand.current = true;
    setProject(id);
    setChoosingProject(false);
  };

  const ready = (!!continueChat || !!project) && hasWords && !attach.busy;
  const start = () => {
    // (Once: a second tap while the sheet slides away would start a second chat.)
    if (!ready || started.current) return;
    if (continueChat) {
      // A send never throws: it shows in the chat at once, and says there if it didn't go.
      void sync.send(continueChat.slot, message());
      return finish({ slot: continueChat.slot });
    }
    if (!project) return;
    dictation.cancel();
    // Only what was chosen is sent, and only to a Mac that can take it.
    // (A provider with no Auto, or no presets, is sent neither, whatever was chosen before it was; nor Auto to a Mac that doesn't let phones use it.)
    // (A model only from the list of where it runs, and its effort only if that model takes it.)
    const ownModel = pickedModel ? { model: pickedModel.value, ...(effort && pickedModel.effort_levels.includes(effort) ? { effort } : {}) } : {};
    const choice = supported ? { permissions: mode, ...(preset && (!chosen || chosen.presets) ? { preset } : {}), ...(canFlow && workflow === "steps" ? { workflow } : {}), ...(chosen ? { provider: chosen.id } : {}), ...ownModel, ...(chosenAccount ? { account: chosenAccount.id } : {}) } : {};
    const text = message();
    const images = canPhotos ? attach.images : [];
    // Asked of the Mac now, as the sheet goes: the start is kept by the app (its page, or its row in the chats, says how it goes).
    const id = newStartId();
    sync.startChat({ id, project, projectName: projects?.find((p) => p.id === project)?.name ?? project, text, choice, images });
    void saveLastProject(project);
    // What was chosen is what the next chat starts on; one forced to Ask (no Auto here) doesn't change that.
    if (supported && !note) void saveNewChatPermissions(permissions);
    // The chat opens now, not once the Mac answers: its page says it is starting, and becomes the chat when the Mac has it.
    finish({ start: id });
  };

  const workflowName = WORKFLOWS.find((w) => w.value === workflow)?.label ?? "Chat";
  // What the project runs on when nothing is chosen, named as the Mac says it ("Opus 5.5", "Max"); its model only while it runs
  // where the project does. "Project's own" only from a Mac too old to say.
  const ownRun = projectRun(controls, project);
  const ownModel = !chosen || chosen.id === ownRun?.provider ? (ownRun?.model ?? null) : null;
  const ownLabel = projectRunLabel(controls, project);
  const presetLabel = controls?.presets.find((p) => p.id === preset)?.name ?? ownModel ?? "Project's own";
  // What it runs on, said in a word or two: the model picked (and its effort), the preset, or the project's own.
  const modelLabel = pickedModel ? [pickedModel.name, effort ? EFFORT_WORDS[effort] ?? effort : null].filter(Boolean).join(", ") : presetLabel;
  // Where it runs has no Auto, or no presets (the Mac's presets are Claude Code's): what it can't do is shown off, with why.
  const noAuto = chosen && !chosen.auto ? noAutoOn(chosen.name) : null;
  const showPresets = (controls?.presets.length ?? 0) > 0 && (!chosen || chosen.presets);
  // What it will run on, said in a line: the options themselves open from it.
  const note = noAuto ?? autoNote(controls);
  // What it starts on: Ask where Auto can't be had (a remembered Auto included).
  const mode: RemotePermissions = note ? "ask" : permissions;
  const summary = [chosen?.name, chosenAccount?.name, canFlow ? workflowName : null, MODES.find((m) => m.value === mode)?.label, pickedModel || !chosen || chosen.presets ? modelLabel : null].filter(Boolean).join(" · ");

  // Which tile of "Run it on" is chosen: where it runs, and for Claude Code which account.
  const [runOn, setRunOn] = useState(false);
  const { plan, providerUsage } = useSyncState();
  const allAccounts = canAccount ? accountsOf(controls) : [];
  const tile = { provider, account: provider === "claude" || providers.length <= 1 ? account : null };
  const pickTile = (t: { provider: string | null; account: string | null }) => {
    if (t.provider !== provider) chooseProvider(t.provider);
    setAccount(t.account);
  };
  // The model chip says the model and its effort ("Opus · High"), else the preset, where it runs, or the project's own.
  const modelChip = pickedModel ? [pickedModel.name, effort ? EFFORT_WORDS[effort] ?? effort : null].filter(Boolean).join(" · ") : preset ? presetLabel : (chosenAccount?.name ?? (chosen ? [chosen.name, ownModel].filter(Boolean).join(" · ") : null) ?? ownLabel ?? "Project's own");
  const projectName = projects?.find((p) => p.id === project)?.name ?? null;

  return (
    <Sheet
      size="large"
      onClose={() => {
        gone.current = true;
        if (started.current) onStarted(started.current);
        else onClose();
      }}
    >
      {(close, scroll) => {
        closeSheet.current = close;
        return (
        // The tools sit right on the keyboard, as the New chat board has them (a large sheet is not lifted by iOS: it is shrunk here).
        // The sheet's own top is not the screen's: the room above it is the offset (else the tools stop that far under the keyboard).
        <View style={{ flex: 1 }} onLayout={(e) => setSheetHeight(e.nativeEvent.layout.height)}>
        <AboveKeyboard offset={sheetHeight > 0 ? Math.max(0, windowHeight - sheetHeight) : 0}>
          {/* As the New chat board has it: its name quiet at the left, Close at the right. */}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: space.lg + 4, paddingTop: 10, paddingBottom: 4 }}>
            <Txt variant="body" tone="ink2" accessibilityRole="header" style={{ flex: 1, fontSize: 15, lineHeight: 20, fontWeight: "600", color: "#9a9aa1" }}>
              {continueChat ? "Carry on" : "New chat"}
            </Txt>
            <SheetPill label="Close" onPress={close} />
          </View>
          <ScrollView ref={scroll} style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: space.lg, paddingTop: 8, paddingBottom: 12, gap: 12 }}>
            {continueChat && (
              <Txt variant="small" tone="ink2" style={{ marginHorizontal: 4 }}>
                This goes to “{continueChat.title}”. Read it first: you can change it.
              </Txt>
            )}
            <View testID="new-chat-box" style={{ gap: 6 }}>
              {pasted.length > 0 && <PastedCards items={pasted} onOpen={(id) => setReadingPaste(pasted.find((p) => p.id === id)?.text ?? null)} onRemove={(id) => setPasted((l) => l.filter((x) => x.id !== id))} />}
              {attach.images.length > 0 && <Thumbnails images={attach.images} onRemove={attach.remove} onMarkUp={setMarking} />}
              {/* The words big, on the sheet itself. */}
              <TextInput
              accessibilityLabel="What to start with"
              value={text}
              {...list}
              onChangeText={(t) => {
                dictation.edited();
                // A long paste is taken out of the box and held above it.
                const out = pastedPart(text, t);
                if (out) {
                  setPasted((l) => [...l, { id: `p${Date.now()}${l.length}`, text: out.pasted }]);
                  list.onChangeText(out.rest);
                  return;
                }
                list.onChangeText(t);
              }}
              autoFocus={!listen}
              placeholder={dictation.listening ? (dictation.ready ? "Listening\u2026" : "Getting ready\u2026") : chosen ? `What should ${chosen.name} start with?` : runsOn === "claude" ? "What should Claude do?" : "What should the agent work on?"}
              placeholderTextColor={colors.ink3}
              multiline
              editable
              selectionColor={colors.hi}
              cursorColor={colors.hi}
              style={{ minHeight: 120, color: colors.ink, fontSize: 24, lineHeight: 31, fontWeight: "600", letterSpacing: -0.2, paddingHorizontal: 4, paddingTop: 8, paddingBottom: 8, textAlignVertical: "top" }}
              />
            </View>
            {(dictation.problem ?? attach.problem) && (
              <Txt variant="small" tone="stop" accessibilityRole="alert">
                {(dictation.problem ?? attach.problem)!.words}
              </Txt>
            )}
          </ScrollView>

          <View style={{ gap: 12, paddingTop: 8, paddingBottom: keyboard ? 12 : Math.max(insets.bottom, 16) + 4 }}>
            {/* The projects to pick from, over the chips, while the project chip is open. */}
            {choosingProject && projects && projects.length > 0 && (
              <FadeSlideIn from={6} ms={180}>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: space.lg }}>
                  {projects.map((p) => (
                    <Pill key={p.id} label={p.name} on={p.id === project} dot={colorOf(p.name)} onPress={() => pickProject(p.id)} />
                  ))}
                </ScrollView>
              </FadeSlideIn>
            )}
            {!continueChat && supported && controls && opened && (
              <Txt variant="small" tone="ink2" style={{ paddingHorizontal: space.lg + 4, fontSize: 13, lineHeight: 18 }}>
                {note ?? (mode === "auto" ? "It starts on Auto: a classifier approves most actions, so the agent rarely asks. Its questions come to this phone." : "It starts on Ask: the agent asks you before it runs anything, and its questions come to this phone.")}
              </Txt>
            )}
            {!continueChat && (
              // The board's chips: where it goes, what it runs on, Ask or Auto, and how it works; they scroll past the sheet's edge.
              <ScrollView testID="new-chat-chips" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingHorizontal: space.lg }}>
                {projects === null && projectsProblem ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <Txt variant="small" tone="stop" accessibilityRole="alert" numberOfLines={2} style={{ maxWidth: 220 }}>
                      {projectsProblem}
                    </Txt>
                    <Button label="Try again" kind="ghost" onPress={() => setAsks((n) => n + 1)} />
                  </View>
                ) : projects === null ? (
                  <Pulse label="Looking at your projects">
                    <Bar w={120} h={40} r={radius.pill} />
                  </Pulse>
                ) : projects.length === 0 ? (
                  <Txt variant="small" tone="ink2" style={{ maxWidth: 260 }}>
                    No projects yet. Open a folder in Lantern on your Mac first.
                  </Txt>
                ) : (
                  <Chip icon={<Sparkle color="#9a9aa1" />} label={projectName ?? "Pick a project"} a11y={`Project: ${projectName ?? "none"}${guessed ? ", guessed from what you said" : ""}`} hint="Picks another project" expanded={choosingProject} onPress={() => setChoosingProject(!choosingProject)} />
                )}
                {supported && controls && (
                  <>
                    <Chip icon={<Gauge color={colors.ink} />} label={modelChip} a11y={`Runs on: ${summary}`} hint="Picks where it runs, its model and effort" onPress={() => setRunOn(true)} />
                    <Chip
                      icon={<Shield color="#9a9aa1" />}
                      label={MODES.find((m) => m.value === mode)?.label ?? "Ask"}
                      a11y={`Permissions: ${MODES.find((m) => m.value === mode)?.label ?? "Ask"}`}
                      hint={note ? "Says why Auto can't be chosen" : mode === "ask" ? "Switches to Auto" : "Switches to Ask"}
                      onPress={() => {
                        // Where Auto can't be had, a tap says why instead (under the chips).
                        setOpened(true);
                        if (note) return;
                        picked.current = true;
                        setPermissions(mode === "ask" ? "auto" : "ask");
                      }}
                    />
                    {canFlow && <Chip label={workflowName} a11y={`How it works: ${workflowName}`} hint={workflow === "chat" ? "Switches to Step by step" : "Switches to Chat"} onPress={() => setWorkflow(workflow === "chat" ? "steps" : "chat")} />}
                  </>
                )}
              </ScrollView>
            )}
            {!continueChat && !(supported && controls) && (
              <Txt variant="small" tone="ink2" style={{ paddingHorizontal: space.lg + 4 }}>
                It starts on Ask: the agent asks you before it runs anything, and its questions come to this phone.
              </Txt>
            )}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: space.lg }}>
              {canPhotos && <PlusButton size={40} busy={attach.busy} full={attach.full} items={[{ label: "Photo Library", icon: "photo", disabled: attach.busy || attach.full, onPress: () => setTimeout(() => void attach.add("library"), 350) }, { label: "Take Photo", icon: "photo", disabled: attach.busy || attach.full, onPress: () => setTimeout(() => void attach.add("camera"), 350) }]} />}
              {dictation.available && (!hasWords || dictation.listening) && <MicButton disc size={40} listening={dictation.listening} ready={dictation.ready} onPress={() => (dictation.listening ? dictation.stop() : void dictation.start())} />}
              <View style={{ flex: 1 }} />
              <SendButton size={48} ready={ready} label={continueChat ? "Send" : "Start the chat"} onPress={start} />
            </View>
          </View>
          {readingPaste !== null && <PastedSheet text={readingPaste} onClose={() => setReadingPaste(null)} />}
          {marking && <MarkupSheet image={marking} onDone={(marked) => attach.replace(marking.id, marked)} onClose={() => setMarking(null)} />}
          {runOn && controls && (
            <RunItOnSheet
              providers={providers}
              accounts={allAccounts}
              plan={plan}
              usage={providerUsage}
              tile={tile}
              onTile={pickTile}
              models={models}
              model={model}
              onModel={pickModel}
              effort={effort}
              onEffort={setEffort}
              presets={showPresets ? controls.presets : []}
              preset={preset}
              onPreset={pickPreset}
              pickFirst={canModel && providers.length > 0 && !chosen}
              own={ownModel}
              ownCaption={ownLabel}
              onClose={() => setRunOn(false)}
            />
          )}
        </AboveKeyboard>
        </View>
        );
      }}
    </Sheet>
  );
}

/** One of the board's chips under the words: an icon and a word or two on a raised pill. */
function Chip({ icon, label, a11y, hint, expanded, disabled = false, onPress }: { icon?: ReactNode; label: string; a11y: string; hint?: string; expanded?: boolean; disabled?: boolean; onPress: () => void }) {
  const colors = useColors();
  return (
    <PressScale accessibilityRole="button" accessibilityLabel={a11y} accessibilityHint={hint} accessibilityState={{ expanded, disabled }} disabled={disabled} opacity={disabled ? 0.55 : 1} onPress={onPress} haptic="select" scaleTo={0.95} style={{ flexDirection: "row", alignItems: "center", gap: 7, minHeight: 38, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.isDark ? colors.raised : colors.paper }}>
      {icon}
      <Txt variant="body" numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: "600", maxWidth: 220 }}>
        {label}
      </Txt>
    </PressScale>
  );
}

/** The project chip's mark: a four-pointed star, in the project's colour. */
function Sparkle({ color }: { color: string }) {
  return (
    <Svg width={14} height={14} viewBox="0 0 14 14" accessibilityElementsHidden>
      <Path d="M7 0.5 8.3 5.7 13.5 7 8.3 8.3 7 13.5 5.7 8.3 0.5 7 5.7 5.7Z" fill={color} />
    </Svg>
  );
}

/** The model chip's mark: a ring most of the way round, as the board draws it. */
function Gauge({ color }: { color: string }) {
  return (
    <Svg width={20} height={20} viewBox="0 0 18 18" accessibilityElementsHidden>
      <Circle cx={9} cy={9} r={7} stroke="#39393d" strokeWidth={2.4} fill="none" />
      <Path d="M9 2a7 7 0 1 1-6.06 3.5" stroke={color} strokeWidth={2.4} fill="none" strokeLinecap="round" />
    </Svg>
  );
}

/** The permissions chip's mark: a shield. */
function Shield({ color }: { color: string }) {
  return (
    <Svg width={13} height={15} viewBox="0 0 15 17" accessibilityElementsHidden>
      <Path d="M7.5 1 13.5 3.3v4.4c0 3.8-2.6 6.6-6 8.3-3.4-1.7-6-4.5-6-8.3V3.3Z" stroke={color} strokeWidth={1.8} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

/** Effort's levels as words ("xhigh" is "Extra high"), as the chat's settings say them. */
const EFFORT_WORDS: Record<string, string> = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** One choice of a group: filled when it is the one chosen. A radio for a screen reader, with what it means as its hint. */
function Pill({ label, on, onPress, hint, disabled, dot }: { label: string; on: boolean; onPress: () => void; hint?: string; disabled?: boolean; /** A project's colour, as a dot before its name. */ dot?: string }) {
  const colors = useColors();
  // Saffron & Ink: every choice a raised pill, the one chosen lit in saffron.
  return (
    <PressScale accessibilityRole="radio" accessibilityLabel={label} accessibilityHint={hint} accessibilityState={{ selected: on, checked: on, disabled: !!disabled }} disabled={disabled} opacity={disabled ? 0.45 : 1} onPress={onPress} haptic="select" scaleTo={0.94} style={{ backgroundColor: on ? (colors.isDark ? `${colors.hi}2e` : colors.hiSoft) : colors.raised, borderRadius: radius.pill, paddingHorizontal: 14, minHeight: 38, justifyContent: "center", borderWidth: 1.5, borderColor: on ? colors.hi : "transparent" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
        {dot && <View accessibilityElementsHidden style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />}
        <Txt variant="small" tone={on ? "ink" : "ink2"} style={{ fontWeight: on ? "700" : "500", lineHeight: 18 }}>
          {label}
        </Txt>
      </View>
    </PressScale>
  );
}
