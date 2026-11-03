import {
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { boardPinsUsed, partPins } from '../parts/partTypes';
import type { PartConfig, Point } from '../parts/types';
import type { PinName } from '../sim/board';
import type { BoardModel } from '../sim/boards';
import type { Size } from './layout';
import { partPinSpots, wireEnds, wireMiddle, wirePath, wiresOf, type CanvasWire, type PinSpot } from './pins';
import { halfway, roundedPath, routeWires } from './routing';

/** What connecting a part's pin to a board pin would mean: why it can't, or something worth knowing. */
export interface PinCheck {
  problem: string | null;
  note: string | null;
}

interface Props {
  /** Every part, at the position it's drawn at. */
  parts: readonly PartConfig[];
  /** The parts' frames, drawn between the wires and the pins' dots, so wires run behind parts. */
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
  /** The selected part, whose wires stand out. */
  selectedPart: string | null;
  onSelectPart: (id: string) => void;
  /** The selected wire, as "<part id> <part pin id>". */
  selected: string | null;
  onSelectWire: (wire: string | null) => void;
}

/** How near a board pin, in screen pixels, a wire's end snaps to it: farther for a finger, which hides what's under it. */
const SNAP = { mouse: 16, touch: 28 };
/** The wires' colours (--wire-0 …), each part's its own while there are enough. */
const COLOURS = 7;

interface Dragging {
  part: PartConfig;
  pinId: string;
  from: PinSpot;
  pointer: Point;
  /** The board pin the end has snapped to. */
  target: PinName | null;
  /** Whether a finger drags it, so the tip goes higher, above the finger. */
  touch: boolean;
}

/**
 * The wires between parts' pins and the board's, routed round the board (see routeWires). Each part pin has a dot to
 * drag a wire from; it snaps to a board pin near the pointer, which says why if the part's pin can't go there. A wire
 * is selected by clicking it (or with Tab), and unplugged with Delete or its × button. A board pin that more than one
 * part uses has a ring round it.
 */
export function Wires(props: Props) {
  const { parts, boardSpots, zoom, toCanvas, check, onWire, onSelectPart, selected, onSelectWire } = props;
  const [dragging, setDragging] = useState<Dragging | null>(null);

  /** The nearest board pin within `snap` screen pixels of `point`, if any. */
  function targetAt(point: Point, snap: number): PinName | null {
    let nearest: PinName | null = null;
    let distance = snap / zoom;
    for (const [name, spot] of boardSpots) {
      const d = Math.hypot(spot.x - point.x, spot.y - point.y);
      if (d < distance) [nearest, distance] = [name, d];
    }
    return nearest;
  }

  function startWire(event: ReactPointerEvent, part: PartConfig, pinId: string, from: PinSpot) {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    onSelectPart(part.id);
    onSelectWire(null);
    const touch = event.pointerType === 'touch';
    const snap = touch ? SNAP.touch : SNAP.mouse;
    const update = (e: PointerEvent) => {
      const pointer = toCanvas(e.clientX, e.clientY);
      setDragging({ part, pinId, from, pointer, target: targetAt(pointer, snap), touch });
    };
    const onEnd = (e: PointerEvent) => {
      window.removeEventListener('pointermove', update);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setDragging(null);
      const target = e.type === 'pointerup' ? targetAt(toCanvas(e.clientX, e.clientY), snap) : null;
      if (target && target !== part.pins[pinId] && !check(part, pinId, target).problem) onWire(part.id, pinId, target);
    };
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    update(event.nativeEvent);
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

  // Each part pin's dot, and its wire, but the one being dragged; and which parts use each board pin.
  const handles = parts.flatMap((part) => {
    const spots = partPinSpots(part);
    return partPins(part).map((partPin) => {
      const name = `${part.name}’s ${partPin.label === 'Pin' ? 'pin' : partPin.label}`;
      return { key: `${part.id} ${partPin.id}`, part, pinId: partPin.id, name, at: spots.get(partPin.id)! };
    });
  });
  // Routed again only as parts move or are wired, not each time a running program's parts change what they show.
  const draggedKey = dragging && `${dragging.part.id} ${dragging.pinId}`;
  const drawn = useMemo(() => {
    const wires = wiresOf(parts, boardSpots, props.i2c).filter((wire) => wire.key !== draggedKey);
    const routes = routeWires(wires.map(wireEnds), props.boardSize);
    // A wire that can't go round the board, as from a part on it, is drawn straight.
    return wires.map((wire, i) => {
      const route = routes[i];
      const path = route ? roundedPath(route) : wirePath(wire.from, wire.to);
      return { ...wire, path, middle: route ? halfway(route) : wireMiddle(wire.from, wire.to) };
    });
  }, [parts, boardSpots, props.i2c, props.boardSize, draggedKey]);
  const users = new Map<PinName, string[]>();
  for (const part of parts) {
    for (const pin of new Set(boardPinsUsed(part, { i2c: props.i2c }))) {
      users.set(pin, [...(users.get(pin) ?? []), part.name]);
    }
  }
  const chosen = drawn.find((wire) => wire.key === selected && !wire.fixed);
  const target = dragging?.target ? boardSpots.get(dragging.target)! : null;
  const targetCheck = dragging?.target ? check(dragging.part, dragging.pinId, dragging.target) : null;
  const shared = [...users].filter(([pin, names]) => names.length > 1 && boardSpots.has(pin));
  const colour = new Map(
    parts.map((part, index) => [part.id, { '--wire-colour': `var(--wire-${index % COLOURS})` } as CSSProperties]),
  );

  return (
    <>
      <svg className="canvas-wires" width={1} height={1}>
        {drawn.map((wire) => {
          const classes = ['wire'];
          if (wire.key === selected) classes.push('selected');
          if (wire.part.id === props.selectedPart) classes.push('mine');
          if (wire.fixed) classes.push('fixed');
          return (
            <g key={wire.key} className={classes.join(' ')} style={colour.get(wire.part.id)}>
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
                  aria-label={`Wire from ${wire.name} to pin ${wire.pin}. Delete unplugs it.`}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    onSelectPart(wire.part.id);
                    onSelectWire(wire.key);
                  }}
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

        {dragging && (
          <>
            {[...boardSpots].map(([name, spot]) => (
              <circle
                key={name}
                className={check(dragging.part, dragging.pinId, name).problem ? 'pin-target misfit' : 'pin-target'}
                cx={spot.x}
                cy={spot.y}
                r={name === dragging.target ? 6 : 4}
              />
            ))}
            <path
              className={targetCheck?.problem ? 'wire-line dragging misfit' : 'wire-line dragging'}
              d={wirePath(dragging.from, target ?? dragging.pointer)}
            />
          </>
        )}

        {handles.map(({ key, part, pinId, name, at }) => {
          const wired = part.pins[pinId] !== undefined;
          return (
            <g key={key} className={wired ? 'pin-handle wired' : 'pin-handle'} style={colour.get(part.id)}>
              <circle className="pin-dot" cx={at.x} cy={at.y} r={wired ? 3 : 4} />
              <circle
                className="pin-grab"
                cx={at.x}
                cy={at.y}
                r={Math.max(7, (props.touch ? 20 : 10) / zoom)}
                onPointerDown={(event) => startWire(event, part, pinId, at)}
              >
                <title>{`${name}${wired ? ` → ${part.pins[pinId]}` : ''}: drag to a board pin`}</title>
              </circle>
            </g>
          );
        })}

        {chosen && (
          <g
            className="wire-unplug"
            role="button"
            aria-label={`Unplug ${chosen.name}`}
            transform={`translate(${chosen.middle.x} ${chosen.middle.y}) scale(${1 / zoom})`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => {
              onWire(chosen.part.id, chosen.pinId, null);
              onSelectWire(null);
            }}
          >
            <title>Unplug</title>
            <circle r={10} />
            <path d="M -4 -4 L 4 4 M 4 -4 L -4 4" />
          </g>
        )}
      </svg>

      {target && targetCheck && (
        <div
          className={targetCheck.problem ? 'wire-tip misfit' : 'wire-tip'}
          // The same size at every zoom, above and right of the pin, and above a finger dragging the wire.
          style={{
            left: target.x,
            top: target.y,
            transform: `scale(${1 / zoom}) translate(10px, calc(-100% - ${dragging!.touch ? 56 : 10}px))`,
          }}
          role="status"
        >
          {targetCheck.problem ?? [`Pin ${dragging!.target}`, targetCheck.note].filter(Boolean).join(' · ')}
        </div>
      )}
    </>
  );
}
