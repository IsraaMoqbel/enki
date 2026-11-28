import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PartConfig } from '../parts/types';
import type { PinInfo } from '../sim/board';
import type { VariableValue } from '../sim/flowchartDebugger';
import { BLOCK_INFO, BLOCK_TYPES, Sequence, partsWithActions } from './blocks';
import { EditorContext, type EditorApi } from './editorContext';
import './flowchart.css';
import {
  findBlock,
  insertBlock,
  isInside,
  moveBlock,
  newBlock,
  removeBlock,
  renameVariable,
  updateBlock,
  type BlockType,
  type Flowchart,
  type ListKey,
  type Variable,
} from './model';
import { TYPED } from './codegen';
import { PART_CODE } from './partCode';
import { useBlockDrag } from './useBlockDrag';
import { readingsNow } from './watch';
import type { ChartProblems } from './validate';

interface Props {
  chart: Flowchart;
  onChange: (chart: Flowchart) => void;
  /** The selected board's pins, for Set pin blocks. */
  pins: readonly PinInfo[];
  /** The project's parts, for part blocks and readings. */
  parts: readonly PartConfig[];
  /** Whether the board has a serial monitor, which flowcharts can print to and read typed from. */
  serial: boolean;
  /** What's wrong with the chart (see validateChart). */
  problems: ChartProblems;
  /** The code made from the chart, to show, and what it is: "Arduino" or "C". */
  code: string;
  codeLanguage: string;
  /** Puts `code` in the Code tab, to go on editing it by hand. */
  onEditCode: () => void;
  /**
   * While the flowchart runs: the running block, whether it's paused there, the variables' values, and the last input
   * each part was given (see Circuit.inputs), for its readings.
   */
  running: {
    block: string | null;
    paused: boolean;
    variables: Record<string, VariableValue>;
    inputs: Record<string, number>;
  } | null;
  breakpoints: ReadonlySet<string>;
  onToggleBreakpoint: (id: string) => void;
}

/** What the readings list says typed is. */
const TYPED_DESCRIPTION =
  'the line sent from the serial monitor, compared as in typed == "on"; a number variable set to it gets the number typed';

export function FlowchartEditor(props: Props) {
  const { chart, onChange, pins, parts, serial, problems, code, codeLanguage, onEditCode, running } = props;
  const { breakpoints, onToggleBreakpoint } = props;
  const [selected, setSelected] = useState<string | null>(null);

  const insert = (list: ListKey, index: number, type: BlockType, partId?: string) => {
    const pin = pins.some((p) => p.name === '13') ? '13' : pins.find((p) => p.digital)!.name;
    const part = parts.find((p) => p.id === partId);
    const block = newBlock(type, { pin, variable: chart.variables[0]?.name ?? '', part });
    onChange(insertBlock(chart, list, index, block));
    setSelected(block.id);
  };

  const { drag, start } = useBlockDrag(
    (payload, list) => payload.kind === 'new' || !isInside(chart, payload.id, list),
    (payload, list, index) => {
      if (payload.kind === 'new') insert(list, index, payload.type, payload.partId);
      else onChange(moveBlock(chart, payload.id, list, index));
    },
  );

  /** A palette click adds the block after the selected one, or at the end of Loop. */
  const addFromPalette = (type: BlockType, partId?: string) => {
    const after = selected ? findBlock(chart, selected) : undefined;
    if (after) insert(after.list, after.index + 1, type, partId);
    else insert('loop', chart.loop.length, type, partId);
  };

  const paletteItem = (key: string, label: string, type: BlockType, hint: string, partId?: string) => (
    <button
      key={key}
      className={`fc-palette-item ${BLOCK_INFO[type].category}`}
      title={hint}
      onPointerDown={(event: ReactPointerEvent) => start(event, { kind: 'new', type, partId }, label)}
      onClick={(event) => {
        event.stopPropagation();
        addFromPalette(type, partId);
      }}
    >
      {label}
    </button>
  );

  const actionParts = partsWithActions(parts);
  const readings = [
    ...parts.flatMap((part) =>
      PART_CODE[part.kind].readings.map((reading) => ({ name: `${part.name}.${reading.id}`, description: reading.description })),
    ),
    ...(serial ? [{ name: TYPED, description: TYPED_DESCRIPTION }] : []),
  ];

  const api: EditorApi = {
    chart,
    pins,
    parts,
    problems,
    selected,
    drag,
    running: running && { block: running.block, paused: running.paused },
    breakpoints,
    toggleBreakpoint: onToggleBreakpoint,
    select: setSelected,
    update: (id, change) => onChange(updateBlock(chart, id, change)),
    remove: (id) => {
      onChange(removeBlock(chart, id));
      setSelected(null);
    },
    insert,
    startDrag: start,
  };

  const draggedType: BlockType | undefined = !drag
    ? undefined
    : drag.payload.kind === 'new'
      ? drag.payload.type
      : findBlock(chart, drag.payload.id)?.block.type;

  return (
    <EditorContext.Provider value={api}>
      <div
        className={drag ? 'flowchart dragging' : 'flowchart'}
        onClick={() => setSelected(null)}
        onKeyDown={(event) => event.key === 'Escape' && setSelected(null)}
      >
        <div className="fc-toolbox">
          <div className="fc-palette" role="toolbar" aria-label="Blocks">
            {BLOCK_TYPES.map((type) => paletteItem(type, BLOCK_INFO[type].name, type, BLOCK_INFO[type].hint))}
          </div>
          <div className="fc-palette" role="toolbar" aria-label="Part blocks">
            <span className="fc-palette-label">Parts</span>
            {actionParts.map((part) =>
              paletteItem(part.id, part.name, 'partAction', `Make ${part.name} do something`, part.id),
            )}
            {actionParts.length === 0 && <span className="fc-tip">Add an LED, buzzer, servo, display or LCD to get its blocks.</span>}
          </div>
          <p className="fc-tip">Drag a block into the flowchart, or click it to add it after the selected one.</p>
          {/* The readings' names, and what each gives when opened (the breakpoint circle says what it does itself). */}
          {readings.length > 0 && (
            <details className="fc-readings" onClick={(event) => event.stopPropagation()}>
              <summary>
                <span>Readings for conditions and values:</span>
                {readings.map((reading) => (
                  <code key={reading.name}>{reading.name}</code>
                ))}
              </summary>
              <ul>
                {readings.map((reading) => (
                  <li key={reading.name}>
                    <code>{reading.name}</code>: {reading.description}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <VariablesPanel
            chart={chart}
            onChange={onChange}
            problems={problems}
            values={running?.variables}
            readings={running && readingsNow(chart, parts, running.inputs)}
          />
        </div>

        <div className="fc-lanes">
          <Lane title="Setup" note="Runs once when the board starts" list="setup" chart={chart} start="Start" end="Then Loop" />
          <Lane title="Loop" note="Runs again and again" list="loop" chart={chart} start="Loop" end="↻ Back to the top of Loop" />
        </div>

        <details className="fc-code" onClick={(event) => event.stopPropagation()}>
          <summary>{codeLanguage} code made from this flowchart</summary>
          <div className="fc-code-actions">
            <button onClick={onEditCode}>Edit as code</button>
            <p className="fc-tip">
              Puts this code in the Code tab, where you can change it by hand. The flowchart stays as it is.
            </p>
          </div>
          <pre>{code}</pre>
        </details>

        {drag && draggedType && (
          <div className={`fc-ghost ${BLOCK_INFO[draggedType].category}`} style={{ left: drag.x, top: drag.y }}>
            {drag.label}
          </div>
        )}
      </div>
    </EditorContext.Provider>
  );
}

/** Setup or Loop. An empty Setup, as most are, takes a line: its name and a place to drop blocks. */
function Lane(props: { title: string; note: string; list: 'setup' | 'loop'; chart: Flowchart; start: string; end: string }) {
  const compact = props.list === 'setup' && props.chart.setup.length === 0;
  return (
    <section className={compact ? 'fc-lane compact' : 'fc-lane'} aria-label={props.title}>
      <header>
        <h3>{props.title}</h3>
        <span>{props.note}</span>
      </header>
      <div className="fc-lane-body">
        {!compact && <div className="fc-terminal">{props.start}</div>}
        <Sequence list={props.list} blocks={props.chart[props.list]} />
        {!compact && <div className="fc-terminal">{props.end}</div>}
      </div>
    </section>
  );
}

function formatValue(value: VariableValue): string {
  if (value === undefined) return '–';
  if (typeof value === 'boolean') return String(value);
  // Floats print with float noise (0.1 shows as 0.10000000149); 6 significant digits is what they hold.
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(6)));
}

const VARIABLE_TYPES: Record<Variable['type'], string> = {
  whole: 'Whole number',
  decimal: 'Decimal number',
  boolean: 'True or false',
};

function VariablesPanel(props: {
  chart: Flowchart;
  onChange: (chart: Flowchart) => void;
  problems: ChartProblems;
  /** Each variable's value while the flowchart runs. */
  values: Record<string, VariableValue> | undefined;
  /** While it runs, the part readings it uses and what each gives now. */
  readings: { name: string; value: VariableValue }[] | null;
}) {
  const { chart, onChange, problems, values, readings } = props;
  // The name a variable had when its name field got focus. Blocks follow the rename when the field loses focus,
  // so they aren't renamed to every half-typed name on the way.
  const renamingFrom = useRef<string | null>(null);

  const change = (index: number, update: Partial<Variable>) =>
    onChange({ ...chart, variables: chart.variables.map((v, i) => (i === index ? { ...v, ...update } : v)) });

  const finishRename = (index: number) => {
    const from = renamingFrom.current;
    const to = chart.variables[index].name;
    renamingFrom.current = null;
    if (from && from !== to && !problems.variables.has(index)) onChange(renameVariable(chart, from, to));
  };

  const add = () => {
    const taken = new Set(chart.variables.map((v) => v.name));
    let name = 'count';
    for (let n = 2; taken.has(name); n++) name = `count${n}`;
    onChange({ ...chart, variables: [...chart.variables, { name, type: 'whole', initial: '0' }] });
  };

  return (
    <section className="fc-variables" aria-label="Variables">
      <h3>Variables</h3>
      {chart.variables.map((variable, index) => (
        <div className="fc-variable" key={index}>
          <input
            aria-label="Variable name"
            value={variable.name}
            spellCheck={false}
            autoCapitalize="off"
            onFocus={() => (renamingFrom.current = variable.name)}
            onBlur={() => finishRename(index)}
            onChange={(event) => change(index, { name: event.target.value.trim() })}
          />
          <select
            aria-label="Variable type"
            value={variable.type}
            onChange={(event) => {
              const type = event.target.value as Variable['type'];
              change(index, { type, initial: type === 'boolean' ? 'false' : '0' });
            }}
          >
            {Object.entries(VARIABLE_TYPES).map(([type, name]) => (
              <option key={type} value={type}>
                {name}
              </option>
            ))}
          </select>
          <label>
            starts at{' '}
            <input
              className="fc-expression"
              aria-label="Start value"
              value={variable.initial}
              spellCheck={false}
              onChange={(event) => change(index, { initial: event.target.value })}
            />
          </label>
          {values && (
            <span className="fc-now" aria-label={`${variable.name} is now`}>
              now {formatValue(values[variable.name])}
            </span>
          )}
          <button
            className="fc-remove-variable"
            aria-label={`Remove variable ${variable.name}`}
            onClick={() => onChange({ ...chart, variables: chart.variables.filter((_, i) => i !== index) })}
          >
            ×
          </button>
          {problems.variables.has(index) && <p className="fc-problem">{problems.variables.get(index)}</p>}
        </div>
      ))}
      <button className="fc-add-variable" onClick={add}>
        + Variable
      </button>
      {readings && readings.length > 0 && (
        <>
          <h3>Readings</h3>
          {readings.map((reading) => (
            <div className="fc-reading" key={reading.name}>
              <code>{reading.name}</code>
              <span className="fc-now" aria-label={`${reading.name} is now`}>
                now {formatValue(reading.value)}
              </span>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
