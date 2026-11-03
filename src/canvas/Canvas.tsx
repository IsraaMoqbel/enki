import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { PART_TYPES } from '../parts/partTypes';
import type { PartConfig, PartKind, Point } from '../parts/types';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import { FRAME, GRID, contentBounds, frameSize, pictureSize, snap, type Size } from './layout';
import type { PinSpot } from './pins';
import { Wires, type PinCheck } from './Wires';
import './canvas.css';

interface Props {
  /** What the board looks like, drawn with its top left corner at (0, 0), and its size there. */
  board: ReactNode;
  boardSize: Size;
  /** The board's pins that parts can be wired to, by name, and where they are. */
  boardSpots: ReadonlyMap<PinName, PinSpot>;
  /** The board's I2C pins, if it has them. */
  i2c: BoardModel['i2c'];
  /** Every part, each with its position (see placeParts). */
  parts: readonly PartConfig[];
  /** The part whose settings show, by id. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** A part was moved to `at`. Moves made with the arrow keys pass the same `group` while the part keeps focus. */
  onMove: (id: string, at: Point, group?: object) => void;
  onRemove: (id: string) => void;
  /** A part was dragged from the palette to `at`, or its button clicked (no `at`: wherever there's room). */
  onAdd: (kind: PartKind, at?: Point) => void;
  /** Why a part of `kind` can't go on the board, or null if it can. */
  cantAdd: (kind: PartKind) => string | null;
  /** What wiring a part's pin to a board pin would mean (see Wires). */
  checkPin: (part: PartConfig, pinId: string, to: PinName) => PinCheck;
  /** A part's pin was wired to a board pin, or unplugged (null). */
  onWire: (partId: string, pinId: string, to: PinName | null) => void;
  /** The part's picture (see PartVisual), its reading under it, and the board pins it uses, after its name. */
  picture: (part: PartConfig) => ReactNode;
  reading: (part: PartConfig) => string;
  pins: (part: PartConfig) => string;
  /** Parts to mark: one with a pin another part uses, or a name that won't do. */
  warnings: ReadonlySet<string>;
  /** Changes when a project or example opens, to fit the view to it. */
  fitKey: unknown;
}

interface View {
  /** Where the canvas's (0, 0) is in the viewport, and how many screen pixels a canvas pixel takes. */
  x: number;
  y: number;
  zoom: number;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
/** The room left around everything when the view fits it, in screen pixels. */
const MARGIN = 24;
// The pointer must move this far before a press becomes a drag, so a click still selects.
const DRAG_THRESHOLD = 4;
/** Parts of a picture that work as the part does, so pressing them presses or turns it instead of moving the part. */
const CONTROLS = 'wokwi-pushbutton, wokwi-potentiometer';
const ARROWS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/**
 * The board and parts on a canvas that pans (drag the background or the board) and zooms (the buttons, or pinch or
 * Ctrl and the scroll wheel). Parts drag around it, and come from the palette above it, dragged or clicked. A part
 * with focus moves with the arrow keys and goes with Delete. Wires run from parts' pins to the board's (see Wires).
 */
export function Canvas(props: Props) {
  const { board, boardSize, boardSpots, parts, selected, onSelect, onMove, onRemove, onAdd, cantAdd, warnings } = props;
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: MARGIN, y: MARGIN, zoom: 1 });
  const [panning, setPanning] = useState(false);
  // The part being dragged, where it is now; it moves in the design when it's dropped.
  const [moving, setMoving] = useState<{ id: string; at: Point } | null>(null);
  // A part being dragged from the palette, where the pointer is, and whether it's over the canvas.
  const [adding, setAdding] = useState<{ kind: PartKind; x: number; y: number; over: boolean } | null>(null);
  // The selected wire (see Wires).
  const [selectedWire, setSelectedWire] = useState<string | null>(null);
  // Moves with the arrow keys while a part keeps focus, so Undo takes them back at once.
  const keyGroup = useRef({});
  // Whether the part just selected was pressed, so it's in view already.
  const pressed = useRef(false);
  const latest = useRef(view);
  useEffect(() => {
    latest.current = view;
  });

  /** The canvas position under a point in the window, with the view at `now`. */
  const toCanvas = (clientX: number, clientY: number, now: View): Point => {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: (clientX - rect.left - now.x) / now.zoom, y: (clientY - rect.top - now.y) / now.zoom };
  };

  /** Shows the board and every part, at 100% at most. */
  function fit() {
    const element = viewport.current;
    if (!element) return;
    const bounds = contentBounds(parts, boardSize);
    const room = { width: element.clientWidth - 2 * MARGIN, height: element.clientHeight - 2 * MARGIN };
    const zoom = clampZoom(Math.min(1, room.width / bounds.width, room.height / bounds.height));
    setView({
      x: Math.round((element.clientWidth - bounds.width * zoom) / 2 - bounds.x * zoom),
      y: Math.round((element.clientHeight - bounds.height * zoom) / 2 - bounds.y * zoom),
      zoom,
    });
  }
  useLayoutEffect(fit, [props.fitKey, boardSize]);

  /** Zooms by `factor` keeping the canvas position at (x, y) in the viewport where it is. */
  function zoomBy(factor: number, x?: number, y?: number) {
    const element = viewport.current!;
    setView((now) => {
      const zoom = clampZoom(now.zoom * factor);
      const [atX, atY] = [x ?? element.clientWidth / 2, y ?? element.clientHeight / 2];
      return { x: atX - ((atX - now.x) * zoom) / now.zoom, y: atY - ((atY - now.y) * zoom) / now.zoom, zoom };
    });
  }

  // Pinching a trackpad comes as the scroll wheel with Ctrl held. Without Ctrl, the wheel scrolls the page.
  useEffect(() => {
    const element = viewport.current!;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomBy(Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // A part selected by the keyboard or just added comes into view.
  useEffect(() => {
    const part = parts.find((p) => p.id === selected);
    if (!part || pressed.current) {
      pressed.current = false;
      return;
    }
    const element = viewport.current!;
    const size = frameSize(part.kind);
    // How far to move something from `start` to `start + length` on screen into `room`: its start first if it's too big.
    const shift = (start: number, length: number, room: number) =>
      start < MARGIN ? MARGIN - start : Math.max(MARGIN - start, Math.min(0, room - MARGIN - (start + length)));
    setView((now) => {
      const dx = shift(part.at!.x * now.zoom + now.x, size.width * now.zoom, element.clientWidth);
      const dy = shift(part.at!.y * now.zoom + now.y, size.height * now.zoom, element.clientHeight);
      return dx || dy ? { ...now, x: now.x + dx, y: now.y + dy } : now;
    });
  }, [selected]);

  /** Pans the view while the pointer drags the background or the board; a click there selects nothing. */
  function startPan(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const element = event.currentTarget;
    const start = { x: event.clientX, y: event.clientY, view };
    let dragged = false;
    element.setPointerCapture(event.pointerId);
    const onMovePointer = (e: PointerEvent) => {
      const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
      if (!dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      dragged = true;
      setPanning(true);
      setView({ ...start.view, x: start.view.x + dx, y: start.view.y + dy });
    };
    const onEnd = () => {
      element.removeEventListener('pointermove', onMovePointer);
      element.removeEventListener('pointerup', onEnd);
      element.removeEventListener('pointercancel', onEnd);
      setPanning(false);
      if (!dragged) {
        onSelect(null);
        setSelectedWire(null);
      }
    };
    element.addEventListener('pointermove', onMovePointer);
    element.addEventListener('pointerup', onEnd);
    element.addEventListener('pointercancel', onEnd);
  }

  /** Selects a part, and drags it unless the press is on one of its controls (a button's cap, a knob). */
  function startMove(event: ReactPointerEvent<HTMLDivElement>, part: PartConfig) {
    event.stopPropagation();
    if (event.button !== 0) return;
    setSelectedWire(null);
    pressed.current = selected !== part.id;
    // A control takes focus as it's pressed, which selects the part (see onFocus).
    if ((event.target as Element).closest(CONTROLS)) return;
    const element = event.currentTarget;
    // Focus first: a name being typed in the settings is finished, and renamed in the flowchart, before they show
    // another part's.
    if (document.activeElement === element) onSelect(part.id);
    else element.focus({ preventScroll: true });
    const start = { x: event.clientX, y: event.clientY };
    const from = part.at!;
    const zoom = view.zoom;
    let dragged = false;
    const at = (e: PointerEvent) => ({
      x: snap(from.x + (e.clientX - start.x) / zoom),
      y: snap(from.y + (e.clientY - start.y) / zoom),
    });
    element.setPointerCapture(event.pointerId);
    const onMovePointer = (e: PointerEvent) => {
      if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
      dragged = true;
      setMoving({ id: part.id, at: at(e) });
    };
    const onEnd = (e: PointerEvent) => {
      element.removeEventListener('pointermove', onMovePointer);
      element.removeEventListener('pointerup', onEnd);
      element.removeEventListener('pointercancel', onEnd);
      if (!dragged) return;
      setMoving(null);
      const to = at(e);
      if (e.type === 'pointerup' && (to.x !== from.x || to.y !== from.y)) onMove(part.id, to);
    };
    element.addEventListener('pointermove', onMovePointer);
    element.addEventListener('pointerup', onEnd);
    element.addEventListener('pointercancel', onEnd);
  }

  function onPartKey(event: ReactKeyboardEvent<HTMLDivElement>, part: PartConfig) {
    // Keys pressed on a control in the picture (a knob turns with the arrow keys) are its own.
    if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    const arrow = ARROWS[event.key];
    if (arrow) {
      event.preventDefault();
      onMove(part.id, { x: part.at!.x + arrow.x * GRID, y: part.at!.y + arrow.y * GRID }, keyGroup.current);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onRemove(part.id);
    }
  }

  /** Drags a new part from the palette; dropped on the canvas, it goes there. A click adds it wherever there's room. */
  function startAdding(event: ReactPointerEvent<HTMLButtonElement>, kind: PartKind) {
    if (event.button !== 0) return;
    const start = { x: event.clientX, y: event.clientY };
    let dragged = false;
    const over = (e: PointerEvent) => {
      const rect = viewport.current!.getBoundingClientRect();
      return e.clientX >= rect.left && e.clientX < rect.right && e.clientY >= rect.top && e.clientY < rect.bottom;
    };
    const onMovePointer = (e: PointerEvent) => {
      if (!dragged && Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_THRESHOLD) return;
      dragged = true;
      setAdding({ kind, x: e.clientX, y: e.clientY, over: over(e) });
    };
    const onEnd = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onMovePointer);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      if (!dragged) return;
      setAdding(null);
      if (e.type === 'pointerup' && over(e)) {
        // The part's frame centred on the pointer.
        const point = toCanvas(e.clientX, e.clientY, latest.current);
        const size = frameSize(kind);
        onAdd(kind, { x: snap(point.x - size.width / 2), y: snap(point.y - size.height / 2) });
      }
      // The click that ends the drag shouldn't also add the part where there's room.
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
    };
    window.addEventListener('pointermove', onMovePointer);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  const grid = GRID * 2 * view.zoom;
  // The parts as they're drawn: one being dragged where it is now.
  const drawn = moving ? parts.map((part) => (part.id === moving.id ? { ...part, at: moving.at } : part)) : parts;
  const ghost = adding && frameSize(adding.kind);

  return (
    <div className="canvas-area">
      <div className="palette" role="toolbar" aria-label="Add a part">
        <span>Add</span>
        {Object.values(PART_TYPES).map((type) => {
          const why = cantAdd(type.kind);
          return (
            <button
              key={type.kind}
              disabled={why !== null}
              title={why ?? `Drag onto the canvas, or click to add a ${type.name.toLowerCase()} where there’s room`}
              onPointerDown={(event) => startAdding(event, type.kind)}
              onClick={() => onAdd(type.kind)}
            >
              + {type.name}
            </button>
          );
        })}
      </div>

      <div
        ref={viewport}
        className={panning ? 'canvas panning' : 'canvas'}
        style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
        onPointerDown={startPan}
        onPointerDownCapture={() => {
          // Typing in the settings ends before the canvas changes what they show (a rename reaches the flowchart).
          const active = document.activeElement;
          if (active instanceof HTMLElement && !viewport.current!.contains(active)) active.blur();
        }}
      >
        <div className="canvas-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          <div className="canvas-board" style={{ width: boardSize.width, height: boardSize.height }}>
            {board}
          </div>
          <Wires
            parts={drawn}
            boardSize={boardSize}
            boardSpots={boardSpots}
            i2c={props.i2c}
            zoom={view.zoom}
            toCanvas={(x, y) => toCanvas(x, y, latest.current)}
            check={props.checkPin}
            onWire={props.onWire}
            selectedPart={selected}
            onSelectPart={onSelect}
            selected={selectedWire}
            onSelectWire={setSelectedWire}
          >
            {drawn.map((part) => {
              const at = part.at!;
              const size = frameSize(part.kind);
              const type = PART_TYPES[part.kind];
              const pins = props.pins(part);
              const classes = ['canvas-part'];
              if (part.id === selected) classes.push('selected');
              if (warnings.has(part.id)) classes.push('warning');
              if (moving?.id === part.id) classes.push('moving');
              return (
                <div
                  key={part.id}
                  className={classes.join(' ')}
                  style={{ left: at.x, top: at.y, width: size.width, height: size.height, padding: FRAME.padding }}
                  tabIndex={0}
                  role="group"
                  aria-label={`${part.name}, ${type.name}${pins ? `, ${pins}` : ''}. Arrow keys move it.`}
                  title={`${part.name}: ${type.name}${pins ? `, ${pins}` : ''}`}
                  onPointerDown={(event) => startMove(event, part)}
                  onFocus={(event) => {
                    if (event.target === event.currentTarget) keyGroup.current = {};
                    onSelect(part.id);
                  }}
                  onKeyDown={(event) => onPartKey(event, part)}
                >
                  <div className="canvas-part-name" style={{ height: FRAME.name }}>
                    <strong>{part.name}</strong> {pins}
                  </div>
                  <div className="canvas-part-picture" style={pictureSize(part.kind)}>
                    {props.picture(part)}
                  </div>
                  <div className="canvas-part-reading" style={{ height: FRAME.reading }}>
                    {props.reading(part)}
                  </div>
                </div>
              );
            })}
          </Wires>
        </div>

        <div className="canvas-zoom" onPointerDown={(event) => event.stopPropagation()}>
          <button onClick={() => zoomBy(1 / 1.25)} aria-label="Zoom out" disabled={view.zoom <= MIN_ZOOM}>
            −
          </button>
          <button onClick={() => zoomBy(1 / view.zoom)} title="Back to 100%">
            {Math.round(view.zoom * 100)}%
          </button>
          <button onClick={() => zoomBy(1.25)} aria-label="Zoom in" disabled={view.zoom >= MAX_ZOOM}>
            +
          </button>
          <button onClick={fit} title="Show the board and every part">
            Fit
          </button>
        </div>
      </div>

      {adding && ghost && (
        <div
          className={adding.over ? 'canvas-ghost over' : 'canvas-ghost'}
          style={{
            left: adding.x - (ghost.width * view.zoom) / 2,
            top: adding.y - (ghost.height * view.zoom) / 2,
            width: ghost.width * view.zoom,
            height: ghost.height * view.zoom,
          }}
        >
          {PART_TYPES[adding.kind].name}
        </div>
      )}
    </div>
  );
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}
