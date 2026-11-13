import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { boardPinsUsed, partPins } from '../parts/partTypes';
import { WIRE_COLOURS, type PartConfig, type Point, type WireColour, type WireLook } from '../parts/types';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import { bendAt, closestPair } from './bends';
import { snap, type Rect, type Size } from './layout';
import { partFrame, partPinSpots, wireEnds, wireMiddle, wirePath, wiresOf } from './pins';
import type { CanvasWire, PinSpot } from './pins';
import { halfway, roundedPath, routeWires } from './routing';
import { toolbarPlace } from './view';

/** What connecting a part's pin to a board pin would mean: why it can't, or something worth knowing. */
export interface PinCheck {
  problem: string | null;
  note: string | null;
}

interface Props {
  /** Every part, at the position it's drawn at. */
  parts: readonly PartConfig[];
  /** The parts' frames, drawn between the wires and the pins' dots, so a wire bent across a part runs behind it. */
  children: ReactNode;
  boardSize: Size;
  /** The board's pins that parts can be wired to, by name. */
  boardSpots: ReadonlyMap<PinName, PinSpot>;
  /** The board's I2C pins, which an LCD on I2C is wired to, if it has them. */
  i2c: BoardModel['i2c'];
  zoom: number;
  /** Whether the screen is mainly touched, so pins are bigger to touch. */
  touch: boolean;
  /** The canvas position under a point in the window. */
  toCanvas: (clientX: number, clientY: number) => Point;
  check: (part: PartConfig, pinId: string, to: PinName) => PinCheck;
  /** Wires a part's pin to a board pin, or unplugs it (null). */
  onWire: (partId: string, pinId: string, to: PinName | null) => void;
  /** Gives a part pin's wire its bends and colour, or takes them away (null), so Enki routes and colours it. */
  onShape: (partId: string, pinId: string, look: WireLook | null) => void;
  /** The selected part, whose wires stand out. */
  selectedPart: string | null;
  onSelectPart: (id: string) => void;
  /** The selected wire, as "<part id> <part pin id>". */
  selected: string | null;
  onSelectWire: (wire: string | null) => void;
}

/** How near a pin, in screen pixels, a wire's end snaps to it: farther for a finger, which hides what's under it. */
const SNAP = { mouse: 16, touch: 28 };
/** How much of the canvas's bottom the zoom buttons take, in screen pixels, which the wire's toolbar keeps clear of. */
const ZOOM_BUTTONS = 44;
/** The wires' colours (--wire-0 …), each part's its own while there are enough, unless the user picks one. */
const COLOURS = 7;
/** How far, in screen pixels, a wire must be dragged before it bends, so a click still selects it. */
const DRAG_THRESHOLD = 4;
/** What the colour buttons say. */
const COLOUR_NAMES: Record<WireColour, string> = {
  red: 'Red',
  orange: 'Orange',
  yellow: 'Yellow',
  green: 'Green',
  blue: 'Blue',
  purple: 'Purple',
  brown: 'Brown',
  grey: 'Grey',
};

/** A part's pin that a wire can end at. */
interface PartEnd {
  part: PartConfig;
  pinId: string;
  name: string;
  at: PinSpot;
}

/** A wire being dragged from a part's pin, to a board pin, or from a board pin, to a part's pin. */
type Dragging =
  | { from: 'part'; end: PartEnd; pointer: Point; target: PinName | null; touch: boolean }
  | { from: 'board'; pin: PinName; at: PinSpot; pointer: Point; target: PartEnd | null; touch: boolean };

/** A wire's bends as they're being dragged, before they're saved. */
interface Bending {
  key: string;
  bends: Point[];
}

/**
 * The wires between parts' pins and the board's, routed round the board and the parts (see routeWires) unless the
 * user has bent them. Each part pin has a dot to drag a wire from; it snaps to a board pin near the pointer, which
 * says why if the part's pin can't go there. A wire is dragged from a board pin the same way, to a part's pin. A wire
 * is selected by clicking it (or with Tab): its tools then give it a colour, straighten it, or unplug it, as Delete
 * does too.
 * Dragging a wire bends it there, and its bends drag too; double-clicking one takes it away. A board pin that more
 * than one part uses has a ring round it.
 */
export function Wires(props: Props) {
  const { parts, boardSpots, zoom, toCanvas, check, onWire, onShape, onSelectPart, selected, onSelectWire } = props;
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [bending, setBending] = useState<Bending | null>(null);
  const snapFor = (touch: boolean) => (touch ? SNAP.touch : SNAP.mouse);

  /** The nearest board pin within `distance` screen pixels of `point`, if any. */
  function boardPinAt(point: Point, distance: number): PinName | null {
    let nearest: PinName | null = null;
    let best = distance / zoom;
    for (const [name, spot] of boardSpots) {
      const d = Math.hypot(spot.x - point.x, spot.y - point.y);
      if (d < best) [nearest, best] = [name, d];
    }
    return nearest;
  }

  /** The nearest part pin within `distance` screen pixels of `point`, if any. */
  function partPinAt(point: Point, distance: number): PartEnd | null {
    let nearest: PartEnd | null = null;
    let best = distance / zoom;
    for (const end of ends) {
      const d = Math.hypot(end.at.x - point.x, end.at.y - point.y);
      if (d < best) [nearest, best] = [end, d];
    }
    return nearest;
  }

  /**
   * Follows the pointer from a press until it's let go: `move` with each position on the canvas, `end` with the last
   * if it was let go rather than cancelled.
   */
  function follow(event: ReactPointerEvent, move: (at: Point) => void, end: (at: Point | null) => void) {
    const update = (e: PointerEvent) => move(toCanvas(e.clientX, e.clientY));
    const onEnd = (e: PointerEvent) => {
      window.removeEventListener('pointermove', update);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      end(e.type === 'pointerup' ? toCanvas(e.clientX, e.clientY) : null);
    };
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    update(event.nativeEvent);
  }

  function startFromPart(event: ReactPointerEvent, end: PartEnd) {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    onSelectPart(end.part.id);
    onSelectWire(null);
    const touch = event.pointerType === 'touch';
    follow(
      event,
      (pointer) => setDragging({ from: 'part', end, pointer, target: boardPinAt(pointer, snapFor(touch)), touch }),
      (at) => {
        setDragging(null);
        const target = at && boardPinAt(at, snapFor(touch));
        const { part, pinId } = end;
        if (!target || target === part.pins[pinId] || check(part, pinId, target).problem) return;
        onWire(part.id, pinId, target);
      },
    );
  }

  function startFromBoard(event: ReactPointerEvent, pin: PinName, at: PinSpot) {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    onSelectWire(null);
    const touch = event.pointerType === 'touch';
    follow(
      event,
      (pointer) => setDragging({ from: 'board', pin, at, pointer, target: partPinAt(pointer, snapFor(touch)), touch }),
      (point) => {
        setDragging(null);
        const target = point && partPinAt(point, snapFor(touch));
        if (!target) return;
        const { part, pinId } = target;
        onSelectPart(part.id);
        if (part.pins[pinId] !== pin && !check(part, pinId, pin).problem) onWire(part.id, pinId, pin);
      },
    );
  }

  /** Selects a wire; dragged, it bends where it was grabbed. */
  function pressWire(event: ReactPointerEvent, wire: DrawnWire) {
    event.stopPropagation();
    onSelectPart(wire.part.id);
    onSelectWire(wire.key);
    if (event.button !== 0) return;
    const start = toCanvas(event.clientX, event.clientY);
    let bent: { bends: Point[]; index: number } | null = null;
    follow(
      event,
      (at) => {
        if (!bent && Math.hypot(at.x - start.x, at.y - start.y) * zoom < DRAG_THRESHOLD) return;
        bent ??= bendAt(wire.points, start);
        bent.bends[bent.index] = { x: snap(at.x), y: snap(at.y) };
        setBending({ key: wire.key, bends: [...bent.bends] });
      },
      (at) => {
        setBending(null);
        if (bent && at) onShape(wire.part.id, wire.pinId, { ...wire.look, bends: bent.bends });
      },
    );
  }

  /** Drags one of the selected wire's bends. */
  function pressBend(event: ReactPointerEvent, wire: DrawnWire, index: number) {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    const bends = [...(wire.look?.bends ?? [])];
    let moved = false;
    follow(
      event,
      (at) => {
        const to = { x: snap(at.x), y: snap(at.y) };
        if (!moved && to.x === bends[index].x && to.y === bends[index].y) return;
        moved = true;
        bends[index] = to;
        setBending({ key: wire.key, bends: [...bends] });
      },
      (at) => {
        setBending(null);
        if (moved && at) onShape(wire.part.id, wire.pinId, { ...wire.look, bends });
      },
    );
  }

  /** Takes a bend away from the selected wire; without any, Enki routes it again. */
  function removeBend(wire: DrawnWire, index: number) {
    const bends = (wire.look?.bends ?? []).filter((_, i) => i !== index);
    shape(wire, { bends: bends.length ? bends : undefined });
  }

  /** Changes a wire's look, keeping what `change` leaves out; with nothing left, the look goes. */
  function shape(wire: DrawnWire, change: WireLook) {
    const look = { ...wire.look, ...change };
    const kept: WireLook = { ...(look.bends && { bends: look.bends }), ...(look.colour && { colour: look.colour }) };
    onShape(wire.part.id, wire.pinId, kept.bends || kept.colour ? kept : null);
  }

  function onWireKey(event: ReactKeyboardEvent, wire: CanvasWire) {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onWire(wire.part.id, wire.pinId, null);
      onSelectWire(null);
    } else if (event.key === 'Escape') {
      onSelectWire(null);
    }
  }

  // Each part pin, to drag a wire from or to; and which parts use each board pin.
  const ends: PartEnd[] = parts.flatMap((part) => {
    const spots = partPinSpots(part);
    return partPins(part).map((partPin) => {
      const name = `${part.name}’s ${partPin.label === 'Pin' ? 'pin' : partPin.label}`;
      return { part, pinId: partPin.id, name, at: spots.get(partPin.id)! };
    });
  });
  // Routed again only as parts move or are wired, not each time a running program's parts change what they show.
  const draggedKey = dragging?.from === 'part' ? `${dragging.end.part.id} ${dragging.end.pinId}` : null;
  const drawn = useMemo(() => {
    const wires = wiresOf(parts, boardSpots, props.i2c).filter((wire) => wire.key !== draggedKey);
    return drawWires(wires, props.boardSize, parts.filter((part) => part.at).map(partFrame), bending);
  }, [parts, boardSpots, props.i2c, props.boardSize, draggedKey, bending]);
  // Board pins to drag wires from: as big as they can be without reaching the next pin.
  const boardGrab = useMemo(() => Math.min(closestPair([...boardSpots.values()]) / 2, 8), [boardSpots]);
  const users = new Map<PinName, string[]>();
  for (const part of parts) {
    for (const pin of new Set(boardPinsUsed(part, { i2c: props.i2c }))) {
      users.set(pin, [...(users.get(pin) ?? []), part.name]);
    }
  }
  const chosen = drawn.find((wire) => wire.key === selected && !wire.fixed);

  // The selected wire's toolbar stays in sight inside the canvas, above the zoom buttons: under the wire's middle, or
  // above it, moved in from an edge it would cross (toolbarPlace), and wrapping on a canvas too narrow for it. Its
  // offset from the wire's middle and its widest are in screen pixels, measured after each render, as the view pans.
  const tools = useRef<HTMLDivElement>(null);
  const [toolsAt, setToolsAt] = useState({ x: 0, y: 0, widest: Infinity });
  useLayoutEffect(() => {
    const element = tools.current;
    const canvas = element?.closest('.canvas')?.getBoundingClientRect();
    if (!element || !canvas) return;
    const box = element.getBoundingClientRect();
    const middle = { x: box.left - toolsAt.x, y: box.top - toolsAt.y };
    const area = { left: canvas.left, top: canvas.top, right: canvas.right, bottom: canvas.bottom - ZOOM_BUTTONS };
    const place = toolbarPlace(middle, { width: box.width, height: box.height }, area);
    const next = { x: place.x - middle.x, y: place.y - middle.y, widest: canvas.width - 16 };
    const moved = Math.abs(next.x - toolsAt.x) > 0.5 || Math.abs(next.y - toolsAt.y) > 0.5;
    if (moved || next.widest !== toolsAt.widest) setToolsAt(next);
  });
  const shared = [...users].filter(([pin, names]) => names.length > 1 && boardSpots.has(pin));
  const colours = new Map(parts.map((part, index) => [part.id, `var(--wire-${index % COLOURS})`]));
  const colourOf = (part: PartConfig, colour?: WireColour) =>
    ({ '--wire-colour': colour ? `var(--wire-${colour})` : colours.get(part.id) }) as CSSProperties;

  // Where a wire being dragged ends, and what connecting it there would mean.
  let dragEnd: { at: PinSpot | Point; tip: PinSpot | null; check: PinCheck | null; label: string } | null = null;
  if (dragging?.from === 'part') {
    const at = dragging.target ? boardSpots.get(dragging.target)! : null;
    const result = dragging.target ? check(dragging.end.part, dragging.end.pinId, dragging.target) : null;
    dragEnd = { at: at ?? dragging.pointer, tip: at, check: result, label: `Pin ${dragging.target}` };
  } else if (dragging?.from === 'board') {
    const target = dragging.target;
    const result = target ? check(target.part, target.pinId, dragging.pin) : null;
    dragEnd = { at: target?.at ?? dragging.pointer, tip: target?.at ?? null, check: result, label: target?.name ?? '' };
  }

  return (
    <>
      <svg className="canvas-wires" width={1} height={1}>
        {drawn.map((wire) => {
          const classes = ['wire'];
          if (wire.key === selected) classes.push('selected');
          if (wire.part.id === props.selectedPart) classes.push('mine');
          if (wire.fixed) classes.push('fixed');
          return (
            <g key={wire.key} className={classes.join(' ')} style={colourOf(wire.part, wire.look?.colour)}>
              <path className="wire-line" d={wire.path} />
              {wire.fixed ? (
                <path className="wire-hit" d={wire.path} onPointerDown={(event) => event.stopPropagation()}>
                  <title>{`${wire.name} → ${wire.pin}: an LCD on I2C uses the board’s SDA and SCL pins`}</title>
                </path>
              ) : (
                <path
                  className="wire-hit"
                  d={wire.path}
                  tabIndex={0}
                  role="button"
                  aria-label={`Wire from ${wire.name} to pin ${wire.pin}. Drag it to bend it; Delete unplugs it.`}
                  onPointerDown={(event) => pressWire(event, wire)}
                  onFocus={() => onSelectWire(wire.key)}
                  onKeyDown={(event) => onWireKey(event, wire)}
                >
                  <title>{`${wire.name} → ${wire.pin}`}</title>
                </path>
              )}
            </g>
          );
        })}
      </svg>

      {props.children}

      <svg className="canvas-wires" width={1} height={1}>
        {shared.map(([pin, names]) => {
          const spot = boardSpots.get(pin)!;
          return (
            <circle key={pin} className="pin-shared" cx={spot.x} cy={spot.y} r={7}>
              <title>{`Pin ${pin} is used by ${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}</title>
            </circle>
          );
        })}

        {!dragging &&
          [...boardSpots].map(([pin, at]) => (
            <circle
              key={pin}
              className="board-pin-grab"
              cx={at.x}
              cy={at.y}
              r={boardGrab}
              onPointerDown={(event) => startFromBoard(event, pin, at)}
            >
              <title>{`Pin ${pin}: drag to a part’s pin`}</title>
            </circle>
          ))}

        {dragging?.from === 'part' &&
          [...boardSpots].map(([name, spot]) => (
            <circle
              key={name}
              className={misfitClass(check(dragging.end.part, dragging.end.pinId, name))}
              cx={spot.x}
              cy={spot.y}
              r={name === dragging.target ? 6 : 4}
            />
          ))}
        {dragging?.from === 'board' &&
          ends.map((end) => (
            <circle
              key={`${end.part.id} ${end.pinId}`}
              className={misfitClass(check(end.part, end.pinId, dragging.pin))}
              cx={end.at.x}
              cy={end.at.y}
              r={end === dragging.target ? 6 : 4}
            />
          ))}
        {dragging && dragEnd && (
          <path
            className={dragEnd.check?.problem ? 'wire-line dragging misfit' : 'wire-line dragging'}
            d={dragging.from === 'part' ? wirePath(dragging.end.at, dragEnd.at) : wirePath(dragging.at, dragEnd.at)}
          />
        )}

        {ends.map((end) => {
          const { part, pinId, name, at } = end;
          const wired = part.pins[pinId] !== undefined;
          return (
            <g
              key={`${part.id} ${pinId}`}
              className={wired ? 'pin-handle wired' : 'pin-handle'}
              style={colourOf(part, part.wires?.[pinId]?.colour)}
            >
              <circle className="pin-dot" cx={at.x} cy={at.y} r={wired ? 3 : 4} />
              <circle
                className="pin-grab"
                cx={at.x}
                cy={at.y}
                r={Math.max(7, (props.touch ? 20 : 10) / zoom)}
                onPointerDown={(event) => startFromPart(event, end)}
              >
                <title>{`${name}${wired ? ` → ${part.pins[pinId]}` : ''}: drag to a board pin`}</title>
              </circle>
            </g>
          );
        })}

        {chosen?.look?.bends?.map((bend, index) => (
          <rect
            key={index}
            className="wire-bend"
            x={bend.x - 4 / zoom}
            y={bend.y - 4 / zoom}
            width={8 / zoom}
            height={8 / zoom}
            onPointerDown={(event) => pressBend(event, chosen, index)}
            onDoubleClick={() => removeBend(chosen, index)}
          >
            <title>Drag to move this bend; double-click to take it away</title>
          </rect>
        ))}
      </svg>

      {chosen && !bending && (
        <div
          className="wire-tools"
          role="toolbar"
          aria-label={`${chosen.name}’s wire`}
          ref={tools}
          // The same size at every zoom, by the middle of the wire.
          style={{
            left: chosen.middle.x,
            top: chosen.middle.y,
            maxWidth: toolsAt.widest,
            transform: `scale(${1 / zoom}) translate(${toolsAt.x}px, ${toolsAt.y}px)`,
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            className={chosen.look?.colour ? 'wire-swatch' : 'wire-swatch chosen'}
            style={colourOf(chosen.part)}
            aria-label="Enki’s colour"
            aria-pressed={!chosen.look?.colour}
            title="Enki’s colour"
            onClick={() => shape(chosen, { colour: undefined })}
          />
          {WIRE_COLOURS.map((colour) => (
            <button
              key={colour}
              className={chosen.look?.colour === colour ? 'wire-swatch chosen' : 'wire-swatch'}
              style={colourOf(chosen.part, colour)}
              aria-label={COLOUR_NAMES[colour]}
              aria-pressed={chosen.look?.colour === colour}
              title={COLOUR_NAMES[colour]}
              onClick={() => shape(chosen, { colour })}
            />
          ))}
          {chosen.look?.bends && (
            <button
              title="Take the bends away, so Enki routes the wire"
              onClick={() => shape(chosen, { bends: undefined })}
            >
              Straighten
            </button>
          )}
          <button
            aria-label={`Unplug ${chosen.name}`}
            title="Unplug"
            onClick={() => {
              onWire(chosen.part.id, chosen.pinId, null);
              onSelectWire(null);
            }}
          >
            ×
          </button>
        </div>
      )}

      {dragEnd?.tip && dragEnd.check && (
        <div
          className={dragEnd.check.problem ? 'wire-tip misfit' : 'wire-tip'}
          // The same size at every zoom, above and right of the pin, and above a finger dragging the wire.
          style={{
            left: dragEnd.tip.x,
            top: dragEnd.tip.y,
            transform: `scale(${1 / zoom}) translate(10px, calc(-100% - ${dragging!.touch ? 56 : 10}px))`,
          }}
          role="status"
        >
          {dragEnd.check.problem ?? [dragEnd.label, dragEnd.check.note].filter(Boolean).join(' · ')}
        </div>
      )}
    </>
  );
}

/** A pin a wire being dragged could end at, greyed out if it can't. */
function misfitClass(result: PinCheck): string {
  return result.problem ? 'pin-target misfit' : 'pin-target';
}

/** A wire as drawn: its path, the points it passes from the board's pin to the part's, its middle, and its look. */
interface DrawnWire extends CanvasWire {
  path: string;
  points: Point[];
  middle: Point;
  look: WireLook | undefined;
}

/**
 * Draws each wire through its bends, or else round the board and the parts (see routeWires), or straight where it
 * can't go round, as from a part on the board. The wire being bent goes through the bends being dragged.
 */
function drawWires(wires: CanvasWire[], board: Size, frames: Rect[], bending: Bending | null): DrawnWire[] {
  const bendsOf = (wire: CanvasWire) =>
    bending?.key === wire.key ? bending.bends : wire.fixed ? undefined : wire.part.wires?.[wire.pinId]?.bends;
  const routed = wires.filter((wire) => !bendsOf(wire)?.length);
  const routes = new Map(routeWires(routed.map(wireEnds), board, frames).map((route, i) => [routed[i].key, route]));
  return wires.map((wire) => {
    const look = wire.fixed ? undefined : wire.part.wires?.[wire.pinId];
    const bends = bendsOf(wire);
    const ends = [wire.to, wire.from].map(({ x, y }) => ({ x, y }));
    if (bends?.length) {
      const points = [ends[0], ...bends, ends[1]];
      return { ...wire, path: roundedPath(points), points, middle: halfway(points), look };
    }
    const route = routes.get(wire.key);
    if (route) return { ...wire, path: roundedPath(route), points: route, middle: halfway(route), look };
    return { ...wire, path: wirePath(wire.from, wire.to), points: ends, middle: wireMiddle(wire.from, wire.to), look };
  });
}
