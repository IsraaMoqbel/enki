import { useMemo, useRef, useState } from 'react';
import type { PinInfo } from '../sim/board';
import { BLOCK_INFO, BLOCK_TYPES, Sequence } from './blocks';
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
import { useBlockDrag } from './useBlockDrag';
import { validateChart, type ChartProblems } from './validate';

interface Props {
  chart: Flowchart;
  onChange: (chart: Flowchart) => void;
  /** The selected board's pins, for Set pin blocks and for checking the chart. */
  pins: readonly PinInfo[];
}

export function FlowchartEditor({ chart, onChange, pins }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const problems = useMemo(() => validateChart(chart, pins), [chart, pins]);

  const insert = (list: ListKey, index: number, type: BlockType) => {
    const pin = pins.some((p) => p.name === '13') ? '13' : pins.find((p) => p.digital)!.name;
    const block = newBlock(type, { pin, variable: chart.variables[0]?.name ?? '' });
    onChange(insertBlock(chart, list, index, block));
    setSelected(block.id);
  };

  const { drag, start } = useBlockDrag(
    (payload, list) => payload.kind === 'new' || !isInside(chart, payload.id, list),
    (payload, list, index) => {
      if (payload.kind === 'new') insert(list, index, payload.type);
      else onChange(moveBlock(chart, payload.id, list, index));
    },
  );

  /** A palette click adds the block after the selected one, or at the end of Loop. */
  const addFromPalette = (type: BlockType) => {
    const after = selected ? findBlock(chart, selected) : undefined;
    if (after) insert(after.list, after.index + 1, type);
    else insert('loop', chart.loop.length, type);
  };

  const api: EditorApi = {
    chart,
    pins,
    problems,
    selected,
    drag,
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
            {BLOCK_TYPES.map((type) => (
              <button
                key={type}
                className={`fc-palette-item ${BLOCK_INFO[type].category}`}
                title={BLOCK_INFO[type].hint}
                onPointerDown={(event) => start(event, { kind: 'new', type }, BLOCK_INFO[type].name)}
                onClick={(event) => {
                  event.stopPropagation();
                  addFromPalette(type);
                }}
              >
                {BLOCK_INFO[type].name}
              </button>
            ))}
          </div>
          <p className="fc-tip">Drag a block into the flowchart, or click one to add it after the selected block.</p>
          <VariablesPanel chart={chart} onChange={onChange} problems={problems} />
        </div>

        <div className="fc-lanes">
          <Lane title="Setup" note="Runs once when the board starts" list="setup" chart={chart} start="Start" end="Then Loop" />
          <Lane title="Loop" note="Runs again and again" list="loop" chart={chart} start="Loop" end="↻ Back to the top of Loop" />
        </div>

        {drag && draggedType && (
          <div className={`fc-ghost ${BLOCK_INFO[draggedType].category}`} style={{ left: drag.x, top: drag.y }}>
            {drag.label}
          </div>
        )}
      </div>
    </EditorContext.Provider>
  );
}

function Lane(props: { title: string; note: string; list: 'setup' | 'loop'; chart: Flowchart; start: string; end: string }) {
  return (
    <section className="fc-lane" aria-label={props.title}>
      <header>
        <h3>{props.title}</h3>
        <span>{props.note}</span>
      </header>
      <div className="fc-lane-body">
        <div className="fc-terminal">{props.start}</div>
        <Sequence list={props.list} blocks={props.chart[props.list]} />
        <div className="fc-terminal">{props.end}</div>
      </div>
    </section>
  );
}

const VARIABLE_TYPES: Record<Variable['type'], string> = {
  whole: 'Whole number',
  decimal: 'Decimal number',
  boolean: 'True or false',
};

function VariablesPanel({ chart, onChange, problems }: { chart: Flowchart; onChange: (chart: Flowchart) => void; problems: ChartProblems }) {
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
    </section>
  );
}
