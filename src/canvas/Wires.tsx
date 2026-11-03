import { useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { partPins } from '../parts/partTypes';
import type { PartConfig, Point } from '../parts/types';
import type { PinName } from '../sim/board';
import { partPinSpots, wireMiddle, wirePath, type PinSpot } from './pins';

/** What connecting a part's pin to a board pin would mean: why it can't, or something worth knowing. */
export interface PinCheck {
  problem: string | null;
  note: string | null;
}

interface Props {
  /** Every part, at the position it's drawn at. */
  parts: readonly PartConfig[];
  /** The board's pins that parts can be wired to, by name. */
  boardSpots: ReadonlyMap<PinName, PinSpot>;
  zoom: number;
  /** The canvas position under a point in the window. */
  toCanvas: (clientX: number, clientY: number) => Point;
  check: (part: PartConfig, pinId: string, to: PinName) => PinCheck;
  /** Wires a part's pin to a board pin, or unplugs it (null). */
  onWire: (partId: string, pinId: string, to: PinName | null) => void;
  onSelectPart: (id: string) => void;
  /** The selected wire, as "<part id> <part pin id>". */
  selected: string | null;
  onSelectWire: (wire: string | null) => void;
}

/** How near a board pin, in screen pixels, a wire's end snaps to it. */
const SNAP = 16;

interface Dragging {
  part: PartConfig;
  pinId: string;
  from: PinSpot;
  pointer: Point;
  /** The board pin the end has snapped to. */
  target: PinName | null;
}

/**
 * The wires between parts' pins and the board's, over the parts. Each part pin has a dot to drag a wire from; it snaps
 * to a board pin near the pointer, which says why if the part's pin can't go there. A wire is selected by clicking it
 * (or with Tab), and unplugged with Delete or its × button.
 */
export function Wires({ parts, boardSpots, zoom, toCanvas, check, onWire, onSelectPart, selected, onSelectWire }: Props) {
  const [dragging, setDragging] = useState<Dragging | null>(null);

  /** The nearest board pin within SNAP of `point`, if any. */
  function targetAt(point: Point): PinName | null {
    let nearest: PinName | null = null;
    let distance = SNAP / zoom;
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
    const update = (e: PointerEvent) => {
      const pointer = toCanvas(e.clientX, e.clientY);
      setDragging({ part, pinId, from, pointer, target: targetAt(pointer) });
    };
    const onEnd = (e: PointerEvent) => {
      window.removeEventListener('pointermove', update);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      setDragging(null);
      const target = e.type === 'pointerup' ? targetAt(toCanvas(e.clientX, e.clientY)) : null;
      if (target && target !== part.pins[pinId] && !check(part, pinId, target).problem) onWire(part.id, pinId, target);
    };
    window.addEventListener('pointermove', update);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    update(event.nativeEvent);
  }

  function onWireKey(event: ReactKeyboardEvent, part: PartConfig, pinId: string) {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onWire(part.id, pinId, null);
      onSelectWire(null);
    } else if (event.key === 'Escape') {
      onSelectWire(null);
    }
  }

  // Each part pin's dot, and its wire if it's wired to a pin the board has.
  type Handle = { key: string; part: PartConfig; pinId: string; label: string; at: PinSpot; wired: boolean };
  const handles: Handle[] = [];
  const wires: { key: string; part: PartConfig; pinId: string; label: string; from: PinSpot; to: PinSpot; pin: PinName }[] = [];
  for (const part of parts) {
    const spots = partPinSpots(part);
    for (const partPin of partPins(part)) {
      const key = `${part.id} ${partPin.id}`;
      const at = spots.get(partPin.id)!;
      const pin = part.pins[partPin.id];
      const to = pin === undefined ? undefined : boardSpots.get(pin);
      handles.push({ key, part, pinId: partPin.id, label: partPin.label, at, wired: pin !== undefined });
      if (to && !(dragging?.part.id === part.id && dragging.pinId === partPin.id)) {
        wires.push({ key, part, pinId: partPin.id, label: partPin.label, from: at, to, pin });
      }
    }
  }
  const chosen = wires.find((wire) => wire.key === selected);
  const middle = chosen && wireMiddle(chosen.from, chosen.to);
  const target = dragging?.target ? boardSpots.get(dragging.target)! : null;
  const targetCheck = dragging?.target ? check(dragging.part, dragging.pinId, dragging.target) : null;
  // The pin's name on a part: "led1’s pin", "sensor1’s TRIG".
  const pinOf = (part: PartConfig, label: string) => `${part.name}’s ${label === 'Pin' ? 'pin' : label}`;

  return (
    <>
      <svg className="canvas-wires" width={1} height={1}>
        {wires.map(({ key, part, pinId, label, from, to, pin }) => (
          <g key={key} className={key === selected ? 'wire selected' : 'wire'}>
            <path className="wire-line" d={wirePath(from, to)} />
            <path
              className="wire-hit"
              d={wirePath(from, to)}
              tabIndex={0}
              role="button"
              aria-label={`Wire from ${pinOf(part, label)} to pin ${pin}. Delete unplugs it.`}
              onPointerDown={(event) => {
                event.stopPropagation();
                onSelectPart(part.id);
                onSelectWire(key);
              }}
              onFocus={() => onSelectWire(key)}
              onKeyDown={(event) => onWireKey(event, part, pinId)}
            >
              <title>{`${pinOf(part, label)} → ${pin}`}</title>
            </path>
          </g>
        ))}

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

        {handles.map(({ key, part, pinId, label, at, wired }) => (
          <g key={key} className={wired ? 'pin-handle wired' : 'pin-handle'}>
            <circle className="pin-dot" cx={at.x} cy={at.y} r={wired ? 3 : 4} />
            <circle
              className="pin-grab"
              cx={at.x}
              cy={at.y}
              r={Math.max(7, 10 / zoom)}
              onPointerDown={(event) => startWire(event, part, pinId, at)}
            >
              <title>{`${pinOf(part, label)}${wired ? ` → ${part.pins[pinId]}` : ''}: drag to a board pin`}</title>
            </circle>
          </g>
        ))}

        {chosen && (
          <g
            className="wire-unplug"
            role="button"
            aria-label={`Unplug ${pinOf(chosen.part, chosen.label)}`}
            transform={`translate(${middle!.x} ${middle!.y}) scale(${1 / zoom})`}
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
          // The same size at every zoom, above and right of the pin.
          style={{ left: target.x, top: target.y, transform: `scale(${1 / zoom}) translate(10px, calc(-100% - 10px))` }}
          role="status"
        >
          {targetCheck.problem ?? [`Pin ${dragging!.target}`, targetCheck.note].filter(Boolean).join(' · ')}
        </div>
      )}
    </>
  );
}
