import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import type { SessionKind } from '../main/types';

const THEME = {
  background: '#1e1e1e',
  foreground: '#d4d4d4',
  cursor: '#d4d4d4',
  selectionBackground: '#264f78',
};

/** One xterm instance. It stays alive while hidden so background sessions keep their screen. */
export class TerminalView {
  readonly element: HTMLDivElement;
  readonly terminal: Terminal;
  private readonly fitAddon = new FitAddon();
  id: string | undefined;
  private exited = false;

  constructor(parent: HTMLElement, readonly kind: SessionKind) {
    this.element = document.createElement('div');
    this.element.className = 'term-view';
    parent.append(this.element);

    this.terminal = new Terminal({
      fontFamily: 'Menlo, "SF Mono", Consolas, "DejaVu Sans Mono", monospace',
      fontSize: 13,
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 10_000,
      theme: THEME,
      linkHandler: { activate: (_event, uri) => { window.open(uri, '_blank', 'noopener'); } },
    });
    this.terminal.loadAddon(this.fitAddon);
    this.terminal.open(this.element);
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      this.terminal.loadAddon(webgl);
    } catch {
      // Keep xterm's default renderer.
    }

    this.terminal.attachCustomKeyEventHandler((event) => {
      // Claude Code takes Esc+Enter as a new line; plain terminals cannot tell Shift+Enter from Enter.
      if (this.kind === 'claude' && event.key === 'Enter' && event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.type === 'keydown' && this.id && !this.exited) window.terminals.write(this.id, '\x1b\r');
        return false;
      }
      return true;
    });
    this.terminal.onData((data) => {
      if (this.id && !this.exited) window.terminals.write(this.id, data);
    });
    this.terminal.onResize(({ cols, rows }) => {
      if (this.id && !this.exited) window.terminals.resize(this.id, cols, rows);
    });
    this.terminal.onTitleChange((title) => {
      if (this.id) window.terminals.setTitle(this.id, title);
    });
    this.fit();
  }

  fit(): void {
    if (this.element.clientWidth > 0 && this.element.clientHeight > 0) this.fitAddon.fit();
  }

  setVisible(visible: boolean): void {
    this.element.classList.toggle('visible', visible);
    if (visible) {
      this.fit();
      this.terminal.focus();
    }
  }

  markExited(exitCode: number): void {
    if (this.exited) return;
    this.exited = true;
    this.terminal.options.disableStdin = true;
    this.terminal.options.cursorBlink = false;
    this.terminal.write(`\r\n\x1b[0;2m[process exited with code ${exitCode} · close with the × in the panel]\x1b[0m\r\n`);
  }

  dispose(): void {
    this.terminal.dispose();
    this.element.remove();
  }
}
