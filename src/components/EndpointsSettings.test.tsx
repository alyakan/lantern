import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EndpointsSettings } from "./EndpointsSettings";

type Saved = { id: string; name: string; url: string; key_env: string | null; models: string[]; auto_mode?: boolean; bypass_permissions?: boolean; context_tokens?: number | null; lean?: boolean; threads?: boolean };
let calls: [string, Record<string, unknown>][] = [];
let listed: (Saved & { key_set: boolean | null; saved_key?: boolean })[] = [];
let answers: Record<string, unknown> = {};

const backend = () =>
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push([cmd, a]);
    if (cmd === "list_endpoints") return listed;
    if (cmd === "save_endpoints") return answers.save instanceof Error ? Promise.reject(answers.save.message) : (a.endpoints as Saved[]);
    if (cmd === "endpoint_key_set") return answers.keyset instanceof Error ? Promise.reject(answers.keyset.message) : { claude: { use_key: false, has_key: false }, endpoint_keys: [a.id], not_yet: "" };
    if (cmd === "endpoint_key_clear") return { claude: { use_key: false, has_key: false }, endpoint_keys: [], not_yet: "" };
    if (cmd === "fetch_endpoint_models") return answers.fetch instanceof Error ? Promise.reject(answers.fetch.message) : answers.fetch;
    return null;
  });
const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, a]) => a);

beforeEach(() => {
  clearMocks();
  calls = [];
  answers = {};
  listed = [{ id: "ollama", name: "Ollama", url: "http://localhost:11434", key_env: "OLLAMA_API_KEY", models: ["qwen3:8b"], key_set: false }];
});
afterEach(cleanup);

describe("Settings → Endpoints: a saved key", () => {
  it("offers a key field for a saved endpoint, saves it by the endpoint's id, and shows only that it is saved", async () => {
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    const field = await screen.findByLabelText("API key for Ollama");
    expect(field).toHaveAttribute("type", "password");
    fireEvent.change(field, { target: { value: "sk-or-v1-SECRETSECRET" } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByText(/A key is saved in your Mac's Keychain for this endpoint\./)).toBeInTheDocument();
    expect(sent("endpoint_key_set")).toEqual([{ id: "ollama", key: "sk-or-v1-SECRETSECRET" }]);
    expect(document.body.textContent).not.toContain("SECRETSECRET");
    expect(screen.queryByLabelText("API key for Ollama")).toBeNull();
  });

  it("shows a key that is saved, hides the variable's status (the key wins), and removes it on request", async () => {
    listed[0].saved_key = true;
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    expect(await screen.findByText(/A key is saved in your Mac's Keychain for this endpoint\./)).toBeInTheDocument();
    expect(screen.queryByText(/isn't set in your login shell/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(sent("endpoint_key_clear")).toEqual([{ id: "ollama" }]));
    expect(await screen.findByLabelText("API key for Ollama")).toBeInTheDocument();
  });

  it("asks to save the endpoint first when it isn't saved, and won't save a key beside unsaved changes", async () => {
    listed = [];
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByText(/No endpoints yet/);
    fireEvent.click(screen.getByRole("button", { name: "OpenRouter" }));
    expect(screen.getByText(/Save the endpoint first, then its key can be added here/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/API key for/)).toBeNull();
  });

  it("holds Save key while the endpoint has unsaved changes (its address decides where the key may go), and says why a key was refused", async () => {
    answers.keyset = new Error("A key is only sent over https, or http to this Mac or its own network.");
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    const field = await screen.findByLabelText("API key for Ollama");
    fireEvent.change(field, { target: { value: "abcdefgh1234" } });
    fireEvent.change(screen.getByDisplayValue("http://localhost:11434"), { target: { value: "http://example.com" } });
    expect(screen.getByRole("button", { name: "Save key" })).toBeDisabled();
    fireEvent.change(screen.getByDisplayValue("http://example.com"), { target: { value: "http://localhost:11434" } });
    fireEvent.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByText(/only sent over https/)).toBeInTheDocument();
  });

  it("doesn't name the endpoint for Fetch once its address was edited: the saved key is only for the address it was saved with", async () => {
    answers.fetch = { models: ["qwen3:8b"], context_tokens: null };
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByLabelText("API key for Ollama");
    fireEvent.change(screen.getByDisplayValue("http://localhost:11434"), { target: { value: "http://localhost:9999" } });
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    await waitFor(() => expect(sent("fetch_endpoint_models")).toEqual([{ url: "http://localhost:9999", keyEnv: "OLLAMA_API_KEY", endpointId: null }]));
  });

  it("asks Fetch to use the endpoint's saved key by its id", async () => {
    answers.fetch = { models: ["qwen3:8b"], context_tokens: null };
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByLabelText("API key for Ollama");
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    await waitFor(() => expect(sent("fetch_endpoint_models")).toEqual([{ url: "http://localhost:11434", keyEnv: "OLLAMA_API_KEY", endpointId: "ollama" }]));
  });
});

describe("Settings → Endpoints", () => {
  it("lists what is saved, says whether its key variable is set, and offers Save only once something changed", async () => {
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    expect(await screen.findByDisplayValue("Ollama")).toBeInTheDocument();
    expect(screen.getByDisplayValue("http://localhost:11434")).toBeInTheDocument();
    expect(screen.getByDisplayValue("qwen3:8b")).toBeInTheDocument();
    expect(screen.getByText("OLLAMA_API_KEY isn't set in your login shell: a chat on this endpoint won't start.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(screen.getByDisplayValue("Ollama"), { target: { value: "Local" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("says where a key goes (a field, kept in the Keychain, or a variable), where a chat's messages go, and what Anthropic does and doesn't support", async () => {
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByDisplayValue("Ollama");
    expect(screen.getByText(/kept in your Mac's Keychain and sent only to this endpoint/)).toBeInTheDocument();
    expect(screen.getByText(/A saved key wins over the variable/)).toBeInTheDocument();
    expect(screen.queryByText(/Lantern keeps no keys/)).toBeNull();
    // What was checked (its messages go to the endpoint), not a claim about everything Claude Code might ever send anywhere.
    expect(screen.getByText(/sends its messages to the endpoint, not to Anthropic/)).toBeInTheDocument();
    expect(screen.queryByText(/sends nothing to Anthropic/)).toBeNull();
    expect(screen.getByText(/Anthropic doesn't support non-Claude models in Claude Code/)).toBeInTheDocument();
  });

  it("adds an endpoint from a preset, saves the models as typed (one each, no repeats), and tells the window", async () => {
    listed = [];
    backend();
    const onSaved = vi.fn();
    render(<EndpointsSettings onSaved={onSaved} />);
    expect(await screen.findByText(/No endpoints yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "OpenRouter" }));
    expect(screen.getByDisplayValue("https://openrouter.ai/api")).toBeInTheDocument();
    expect(screen.getByDisplayValue("OPENROUTER_API_KEY")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Models/), { target: { value: "openai/gpt-5, anthropic/claude-sonnet-4-5\nopenai/gpt-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    // The id is the backend's to make; the key is a variable's NAME, and nothing else about a key goes.
    expect(sent("save_endpoints")).toEqual([{ endpoints: [{ id: "", name: "OpenRouter", url: "https://openrouter.ai/api", key_env: "OPENROUTER_API_KEY", models: ["openai/gpt-5", "anthropic/claude-sonnet-4-5"], auto_mode: false, bypass_permissions: false, context_tokens: null, lean: false, threads: false }] }]);
  });

  it("has Auto off for an endpoint until it is allowed, says its model approves its own actions, and saves the choice", async () => {
    backend();
    const onSaved = vi.fn();
    render(<EndpointsSettings onSaved={onSaved} />);
    const allow = await screen.findByRole("checkbox", { name: "Allow Auto mode" });
    expect(allow).not.toBeChecked();
    expect(screen.getByText(/runs on this endpoint's model, so that model approves its own actions/)).toBeInTheDocument();
    fireEvent.click(allow);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(sent("save_endpoints")).toEqual([{ endpoints: [{ id: "ollama", name: "Ollama", url: "http://localhost:11434", key_env: "OLLAMA_API_KEY", models: ["qwen3:8b"], auto_mode: true, bypass_permissions: false, context_tokens: null, lean: false, threads: false }] }]);
  });

  it("keeps Skip permission checks in Auto mode off and disabled until Allow Auto mode is on, clears it when Auto is turned off, and saves it when opted in", async () => {
    backend();
    const onSaved = vi.fn();
    render(<EndpointsSettings onSaved={onSaved} />);
    const allow = await screen.findByRole("checkbox", { name: "Allow Auto mode" });
    const skip = screen.getByRole("checkbox", { name: "Skip permission checks in Auto mode" });
    expect(skip).not.toBeChecked();
    expect(skip).toBeDisabled();
    expect(screen.getByText(/No permission checks or prompts run before file edits or commands in Auto mode \(Ask still prompts as usual\)/)).toBeInTheDocument();

    fireEvent.click(allow);
    expect(skip).toBeEnabled();
    expect(skip).not.toBeChecked();
    fireEvent.click(skip);
    expect(skip).toBeChecked();

    // Turning Allow Auto mode off immediately clears and disables the bypass checkbox.
    fireEvent.click(allow);
    expect(skip).not.toBeChecked();
    expect(skip).toBeDisabled();

    // Turning Allow Auto mode back on leaves bypass unchecked until explicitly ticked again, then Save sends both.
    fireEvent.click(allow);
    expect(skip).toBeEnabled();
    expect(skip).not.toBeChecked();
    fireEvent.click(skip);
    expect(skip).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(sent("save_endpoints")).toEqual([{ endpoints: [{ id: "ollama", name: "Ollama", url: "http://localhost:11434", key_env: "OLLAMA_API_KEY", models: ["qwen3:8b"], auto_mode: true, bypass_permissions: true, context_tokens: null, lean: false, threads: false }] }]);
  });

  it("shows why saving was refused, in the backend's words, and doesn't tell the window", async () => {
    backend();
    answers.save = new Error("A key is only sent over https, or http to this Mac or its own network.");
    const onSaved = vi.fn();
    render(<EndpointsSettings onSaved={onSaved} />);
    fireEvent.change(await screen.findByDisplayValue("http://localhost:11434"), { target: { value: "http://example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A key is only sent over https");
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("fills the models in from the endpoint, and says why when it can't", async () => {
    backend();
    answers.fetch = { models: ["qwen3:8b", "gpt-oss:20b"], context_tokens: null };
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByDisplayValue("Ollama");
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    await waitFor(() => expect((screen.getByLabelText(/^Models/) as HTMLTextAreaElement).value).toBe("qwen3:8b\ngpt-oss:20b"));
    // The key's NAME goes with it (the backend reads the value from the login shell), never a value.
    expect(sent("fetch_endpoint_models")).toEqual([{ url: "http://localhost:11434", keyEnv: "OLLAMA_API_KEY", endpointId: "ollama" }]);
    answers.fetch = new Error("Couldn't reach it. Is it running?");
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    expect(await screen.findByText("Couldn't reach it. Is it running?")).toBeInTheDocument();
    expect((screen.getByLabelText(/^Models/) as HTMLTextAreaElement).value).toBe("qwen3:8b\ngpt-oss:20b");
  });

  it("removes an endpoint from the list, and saves the list without it", async () => {
    backend();
    const onSaved = vi.fn();
    render(<EndpointsSettings onSaved={onSaved} />);
    await screen.findByDisplayValue("Ollama");
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.getByText(/No endpoints yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent("save_endpoints")).toEqual([{ endpoints: [] }]);
  });

  it("sets up llama.cpp on another computer: a lean start, and the context size and model its server reports", async () => {
    listed = [];
    backend();
    answers.fetch = { models: ["qwen4"], context_tokens: 98304 };
    render(<EndpointsSettings onSaved={() => {}} />);
    await screen.findByText(/No endpoints yet/);
    fireEvent.click(screen.getByRole("button", { name: "llama.cpp" }));
    fireEvent.change(screen.getByDisplayValue("http://localhost:8080"), { target: { value: "http://192.168.1.20:8080" } });
    expect(screen.getByRole("checkbox", { name: "Lean start" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    expect(await screen.findByDisplayValue("98304")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent("save_endpoints")).toEqual([{ endpoints: [{ id: "", name: "llama.cpp", url: "http://192.168.1.20:8080", key_env: null, models: ["qwen4"], auto_mode: false, bypass_permissions: false, context_tokens: 98304, lean: true, threads: false }] }]));
  });

  it("lets other chats start threads on an endpoint only once it is switched on, and says what that sends where", async () => {
    backend();
    render(<EndpointsSettings onSaved={() => {}} />);
    const box = await screen.findByRole("checkbox", { name: "Other chats can start threads here" });
    expect(box).not.toBeChecked();
    expect(screen.getByText(/sends this server the task and the project's code/)).toBeInTheDocument();
    fireEvent.click(box);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect((sent("save_endpoints")[0].endpoints as Saved[])[0]).toMatchObject({ id: "ollama", threads: true, auto_mode: false }));
  });

  it("keeps a typed context size when the server reports none, takes 96k for 98304, and says when a size is too small or no number", async () => {
    backend();
    answers.fetch = { models: ["qwen3:8b"], context_tokens: null };
    render(<EndpointsSettings onSaved={() => {}} />);
    const size = await screen.findByLabelText(/^Context size/);
    fireEvent.change(size, { target: { value: "8000" } });
    expect(screen.getByText("Claude Code needs at least 32,768 tokens.")).toBeInTheDocument();
    fireEvent.change(size, { target: { value: "lots" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ollama's context size isn't a number of tokens");
    expect(sent("save_endpoints")).toEqual([]);
    fireEvent.change(size, { target: { value: "96k" } });
    fireEvent.click(screen.getByRole("button", { name: "Fetch models" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Fetch models" })).toBeEnabled());
    expect(size).toHaveValue("96k");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(sent("save_endpoints")).toHaveLength(1));
    expect((sent("save_endpoints")[0].endpoints as Saved[])[0]).toMatchObject({ context_tokens: 98304, lean: false });
  });
});
