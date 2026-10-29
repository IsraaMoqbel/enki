// Kept apart from blocks.tsx so that hot reloading the blocks during development keeps the same context object.
import { createContext, useContext, type PointerEvent as ReactPointerEvent } from 'react';
import type { PinInfo } from '../sim/board';
import type { Block, BlockType, Flowchart, ListKey } from './model';
import type { DragPayload, DragState } from './useBlockDrag';
import type { ChartProblems } from './validate';

/** What every block in the editor needs, shared through context instead of passed down each level. */
export interface EditorApi {
  chart: Flowchart;
  pins: readonly PinInfo[];
  problems: ChartProblems;
  selected: string | null;
  drag: DragState | null;
  select: (id: string | null) => void;
  update: (id: string, change: (block: Block) => Block) => void;
  remove: (id: string) => void;
  insert: (list: ListKey, index: number, type: BlockType) => void;
  startDrag: (event: ReactPointerEvent, payload: DragPayload, label: string) => void;
}

export const EditorContext = createContext<EditorApi | null>(null);

export function useEditor(): EditorApi {
  return useContext(EditorContext)!;
}
