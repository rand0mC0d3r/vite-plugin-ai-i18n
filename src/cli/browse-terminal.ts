import { emitKeypressEvents } from "node:readline";
import type { Readable, Writable } from "node:stream";

import type { StatsReport } from "../core/stats.js";
import { type CostSummary, NO_COSTS } from "./browse-costs.js";
import {
  type BrowseKey,
  type BrowseState,
  hasPruneWork,
  type Inspector,
  type Language,
  NO_INSPECTOR,
  type PruneNotice,
  reduceKey,
  renderScreen,
  type ScreenSize,
  unavailableNotice,
} from "./browse-model.js";
import { colorEnabled, createPaint } from "./browse-style.js";

/** Switches to the alternate screen and hides the cursor, so the terminal is restored on exit. */
const ENTER_SCREEN = "\x1b[?1049h\x1b[?25l";
const LEAVE_SCREEN = "\x1b[?25h\x1b[?1049l";
const CLEAR = "\x1b[H\x1b[2J";

export interface TerminalInput extends Readable {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
}

export interface TerminalOutput extends Writable {
  isTTY?: boolean;
  columns?: number;
  rows?: number;
}

const DEFAULT_SIZE = { width: 80, height: 24 };

/** The output's size, or 80×24 when it reports no size or a zero one (for example a pseudo-terminal before resizing). */
function screenSize(output: TerminalOutput): ScreenSize {
  const usable = (value: number | undefined, fallback: number): number =>
    value !== undefined && value > 0 ? value : fallback;
  return {
    width: usable(output.columns, DEFAULT_SIZE.width),
    height: usable(output.rows, DEFAULT_SIZE.height),
  };
}

/**
 * What the browser shows: the languages, the details inspector, the prune notice, the registry statistics, the recorded
 * costs and a status line.
 */
export interface BrowserData {
  languages: Language[];
  inspector: Inspector;
  notice: PruneNotice | undefined;
  /** `undefined` when there is no registry yet. */
  report: StatsReport | undefined;
  /** Totals of the AI calls recorded in the registry, shown by the costs report. */
  costs: CostSummary;
  /** Outcome of the last translation run, shown in the status line until the next action. */
  status?: string;
}

/**
 * Runs the interactive browser on the given streams and resolves when the user quits. Raw mode is enabled on a TTY
 * input and reset on exit. Each keypress redraws the screen, and so does a terminal resize. Colour follows
 * `colorEnabled` for the output and `env` (`process.env` by default). `inspector` supplies the details pane.
 *
 * When `prune` is given, x offers to prune the catalogue and y runs it. When `translate` is given, t translates every
 * missing message. Each returns the data to show afterwards, so the browser reloads its languages and notice. If one
 * throws, the notice or status line says why and the data stays as it was.
 */
export function runBrowser(
  languages: Language[],
  sourceLocale: string,
  io: {
    input: TerminalInput;
    output: TerminalOutput;
    env?: Record<string, string | undefined>;
    inspector?: Inspector;
    notice?: PruneNotice;
    report?: StatsReport | undefined;
    costs?: CostSummary;
    prune?: () => Promise<BrowserData>;
    translate?: () => Promise<BrowserData>;
  },
): Promise<void> {
  const { input, output } = io;
  const paint = createPaint(colorEnabled(output.isTTY, io.env ?? process.env));
  return new Promise((resolve) => {
    let state: BrowseState = { view: "languages", selected: 0 };
    let data: BrowserData = {
      languages,
      inspector: io.inspector ?? NO_INSPECTOR,
      notice: io.notice,
      report: io.report,
      costs: io.costs ?? NO_COSTS,
    };
    let busy = false;
    const draw = (): void => {
      output.write(
        CLEAR +
          renderScreen(
            state,
            data.languages,
            sourceLocale,
            screenSize(output),
            paint,
            data.inspector,
            data.notice,
            data.report,
            data.status,
            data.costs,
          ),
      );
    };
    const runPrune = async (selected: number, prune: () => Promise<BrowserData>): Promise<void> => {
      busy = true;
      try {
        data = await prune();
      } catch (error) {
        data = { ...data, notice: unavailableNotice(error) };
      }
      busy = false;
      const last = Math.max(0, data.languages.length - 1);
      state = { view: "languages", selected: Math.min(selected, last) };
      draw();
    };
    const runTranslate = async (selected: number, translate: () => Promise<BrowserData>): Promise<void> => {
      busy = true;
      data = { ...data, status: "Translating every locale..." };
      draw();
      try {
        data = await translate();
      } catch (error) {
        data = { ...data, status: `Translation failed: ${error instanceof Error ? error.message : String(error)}` };
      }
      busy = false;
      const last = Math.max(0, data.languages.length - 1);
      state = { view: "languages", selected: Math.min(selected, last) };
      draw();
    };
    const onKeypress = (_sequence: string | undefined, key: BrowseKey | undefined): void => {
      if (key === undefined || busy) return;
      if (state.view === "prune" && key.name === "y" && io.prune !== undefined) {
        void runPrune(state.selected, io.prune);
        return;
      }
      if (state.view === "languages" && key.name === "t" && io.translate !== undefined) {
        void runTranslate(state.selected, io.translate);
        return;
      }
      const canPrune = io.prune !== undefined && hasPruneWork(data.notice);
      const next = reduceKey(state, key, data.languages, sourceLocale, canPrune, data.costs);
      if (next === null) {
        finish();
        return;
      }
      state = next;
      draw();
    };
    const finish = (): void => {
      input.off("keypress", onKeypress);
      output.off("resize", draw);
      if (input.isTTY === true) input.setRawMode?.(false);
      input.pause();
      output.write(LEAVE_SCREEN);
      resolve();
    };

    emitKeypressEvents(input);
    if (input.isTTY === true) input.setRawMode?.(true);
    output.write(ENTER_SCREEN);
    input.on("keypress", onKeypress);
    output.on("resize", draw);
    input.resume();
    draw();
  });
}
