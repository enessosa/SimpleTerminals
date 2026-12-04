# Diagrams

PlantUML sources (`.puml`) with dark-mode SVGs rendered by `plantuml -tsvg --dark-mode`.

## SimpleTerminals - Architecture
Renderer, preload bridge, main process modules and the PTY processes that report back through the local hook server.

![SimpleTerminals - Architecture](architecture-component.svg)

Source: [architecture-component.puml](architecture-component.puml)

## Main process - Core classes
`SessionManager` owns the PTYs, `AppState` owns projects, sessions and plan limits and hands snapshots to the renderer.

![Main process - Core classes](main-class.svg)

Source: [main-class.puml](main-class.puml)

## Claude session - from prompt to notification
How a Claude Code session is started with `--settings` and how its hooks turn into state changes and notifications.

![Claude session - from prompt to notification](claude-turn-sequence.svg)

Source: [claude-turn-sequence.puml](claude-turn-sequence.puml)

## Session activity
The activity states of a session and the hooks or keys that change them.

![Session activity](session-state.svg)

Source: [session-state.puml](session-state.puml)
