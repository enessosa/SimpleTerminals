# SimpleTerminals

**Real Claude Code, Codex and shell terminals in one window, with an overview that stays out of the way.**

SimpleTerminals runs the installed, unmodified `claude` and `codex` CLIs in real terminals. What you see is exactly what you would see in any terminal: same UI, same slash commands, same token use. Around them it adds only what costs no tokens:

- **Projects and sessions:** a panel lists your project folders and the sessions running in them. Start Claude Code, Codex or a shell in a project with one click, switch between sessions, close them.
- **Status at a glance:** context usage per session and the plan limits (5 hours, 7 days) of Claude and Codex, read from what the CLIs already report.
- **Notifications:** a system notification and a dock badge when a session finishes or needs you while you look elsewhere.

The panel is an overlay. It slides out when the mouse touches the left edge of the window (or stays with ⌘B) and lies above the terminal, so the terminal never changes its size.

## Download

Get the latest build from [Releases](https://github.com/enessosa/SimpleTerminals/releases/latest):

| System | File |
|---|---|
| macOS (Apple Silicon) | `SimpleTerminals-<version>-mac-arm64.dmg` |
| Windows (x64) | `SimpleTerminals-<version>-win-x64.exe` |
| Linux (x64) | `SimpleTerminals-<version>-linux-x86_64.AppImage` |

The builds are not signed with a developer certificate:

- **macOS:** move the app to Applications, then run `xattr -cr /Applications/SimpleTerminals.app` once (otherwise macOS calls it damaged).
- **Windows:** SmartScreen warns about an unknown publisher: *More info* → *Run anyway*.
- **Linux:** `chmod +x SimpleTerminals-*.AppImage`, then start it.

## Why

SimpleTerminals is the follow-up to [PromptSys](https://github.com/enessosa/PromptSys), which put a negotiated, card-based context layer in front of the model. In daily use the plain terminal kept winning, because it was simpler. The cards were sent with every message: a permanent insurance payment against a misunderstanding that happens maybe once every two weeks.

**Lesson learned:** Adding more options or more control sometimes costs more than it enables. So this app wraps the terminals and leaves them alone.

## How it follows the sessions

Nothing in your own configuration is changed.

| | Claude Code | Codex |
|---|---|---|
| Started with | `--settings <file>`: hooks for prompt, tool use, stop and notifications, and a status line | `-c notify=[…]` |
| Finished / needs you | `Stop` and `Notification` hooks | `agent-turn-complete` and `approval-requested` |
| Context, model, plan limits | the status line JSON | the session file in `~/.codex/sessions` |

The extra status line only forwards its input to the app and then runs **your own** status line command (from your user or project settings), so the terminal looks as usual. Hooks and `notify` call a local endpoint (`127.0.0.1`, random port, random token per app start) with `curl`.

## Architecture

![Architecture](docs/diagrams/architecture-component.svg)

![Claude session - from prompt to notification](docs/diagrams/claude-turn-sequence.svg)

![Session activity](docs/diagrams/session-state.svg)

More in [docs/diagrams](docs/diagrams/README.md) (sources are PlantUML).

## Shortcuts (macOS; Ctrl+Shift on Windows and Linux)

| | |
|---|---|
| ⌘T / ⇧⌘T / ⌥⌘T | New Claude / Codex / shell session in the current project |
| ⌘O | Add project folder |
| ⌘W | Close session |
| ⌘1 … ⌘9, ⇧⌘[ / ⇧⌘] | Go to session |
| ⌘B | Pin or hide the panel |
| ⇧Enter | New line in Claude Code |

## Development

```sh
npm install        # also rebuilds node-pty for Electron
npm start          # build and launch
npm run typecheck
npm run lint
npm test
npm run pack       # unpacked app in dist/
npm run dist       # installers for the current system in dist/
```

Requires the `claude` and/or `codex` CLI on your `PATH` (the app starts them through your login shell). Built and tested on macOS; Windows and Linux builds are configured but not tested yet.

Releases: push a tag like `v0.1.0`. The [Release workflow](.github/workflows/release.yml) builds the app on macOS, Windows and Linux and publishes it with the tag's version.

## License

MIT
