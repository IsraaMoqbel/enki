// Kept apart from blocks.tsx so that hot reloading the blocks during development keeps the same context object.
import { createContext, useContext, type PointerEvent as ReactPointerEvent } from 'react';
import type { PartConfig } from '../parts/types';
import type { PinInfo } from '../sim/board';
import type { Block, BlockType, Flowchart, ListKey } from './model';
import type { DragPayload, DragState } from './useBlockDrag';
import type { ChartProblems } from './validate';

/** What every block in the editor needs, shared through context instead of passed down each level. */
export interface EditorApi {
  chart: Flowchart;
  pins: readonly PinInfo[];
  parts: readonly PartConfig[];
  problems: ChartProblems;
  selected: string | null;
  drag: DragState | null;
  /** While a flowchart runs: the block running now (or about to run, when paused). */
  running: { block: string | null; paused: boolean } | null;
  breakpoints: ReadonlySet<string>;
  toggleBreakpoint: (id: string) => void;
  select: (id: string | null) => void;
  update: (id: string, change: (block: Block) => Block) => void;
  remove: (id: string) => void;
  /** Adds a new block; a part action block also needs the part. */
  insert: (list: ListKey, index: number, type: BlockType, partId?: string) => void;
  startDrag: (event: ReactPointerEvent, payload: DragPayload, label: string) => void;
}

export const EditorContext = createContext<EditorApi | null>(null);

export function useEditor(): EditorApi {
  return useContext(EditorContext)!;
}
