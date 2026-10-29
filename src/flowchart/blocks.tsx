import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { PartConfig } from '../parts/types';
import { useEditor } from './editorContext';
import { childLists, type Block, type BlockType, type ListKey, type PartActionBlock } from './model';
import { PART_CODE } from './partCode';

type Category = 'output' | 'time' | 'data' | 'control' | 'device';

export const BLOCK_INFO: Record<BlockType, { name: string; category: Category; hint: string }> = {
  writePin: { name: 'Set pin', category: 'output', hint: 'Turn a pin HIGH or LOW' },
  delay: { name: 'Wait', category: 'time', hint: 'Pause for some milliseconds' },
  setVariable: { name: 'Set variable', category: 'data', hint: 'Store a value in a variable' },
  if: { name: 'If', category: 'control', hint: 'Do one thing or another, depending on a condition' },
  repeat: { name: 'Repeat', category: 'control', hint: 'Do the blocks inside a number of times' },
  while: { name: 'While', category: 'control', hint: 'Keep doing the blocks inside while a condition is true' },
  print: { name: 'Print', category: 'output', hint: 'Show text or a value in the serial monitor' },
  partAction: { name: 'Part', category: 'device', hint: 'Make a part do something' },
};

/** The general blocks. Part blocks are offered per part, by the part's name. */
export const BLOCK_TYPES = (Object.keys(BLOCK_INFO) as BlockType[]).filter((type) => type !== 'partAction');

/** The project's parts that have actions, so blocks can use them. */
export function partsWithActions(parts: readonly PartConfig[]): readonly PartConfig[] {
  return parts.filter((part) => PART_CODE[part.kind].actions.length > 0);
}

/** A list of blocks joined top to bottom, with a drop slot before, between and after them. */
export function Sequence({ list, blocks }: { list: ListKey; blocks: Block[] }) {
  return (
    <div className={blocks.length ? 'fc-sequence' : 'fc-sequence empty'}>
      <Slot list={list} index={0} empty={blocks.length === 0} />
      {blocks.map((block, index) => (
        <Fragment key={block.id}>
          <BlockView block={block} place={`${list}#${index}`} />
          <Slot list={list} index={index + 1} />
        </Fragment>
      ))}
    </div>
  );
}

/** A place a block can go: a drop target while dragging, and a + button that offers the blocks to add. */
function Slot({ list, index, empty = false }: { list: ListKey; index: number; empty?: boolean }) {
  const { drag, insert, parts } = useEditor();
  // Where the menu opens, in viewport coordinates. It's fixed-position so a scrolling lane can't clip it.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number; above: boolean } | null>(null);
  const key = `${list}#${index}`;
  const close = useCallback(() => setMenuAt(null), []);

  return (
    <div className={['fc-slot', empty && 'empty', drag?.over === key && 'over'].filter(Boolean).join(' ')} data-slot={key}>
      <button
        className="fc-add"
        aria-label="Add a block here"
        aria-expanded={menuAt !== null}
        onClick={(event) => {
          const button = event.currentTarget.getBoundingClientRect();
          const menuHeight = MENU_ITEM_HEIGHT * (BLOCK_TYPES.length + partsWithActions(parts).length) + 16;
          const above = button.bottom + menuHeight > window.innerHeight;
          setMenuAt(menuAt ? null : { x: button.left + button.width / 2, y: above ? button.top - 4 : button.bottom + 4, above });
        }}
      >
        +
      </button>
      {empty && <span className="fc-empty-hint">Drop blocks here</span>}
      {menuAt && (
        <BlockMenu
          at={menuAt}
          onPick={(type, partId) => {
            insert(list, index, type, partId);
            close();
          }}
          onClose={close}
        />
      )}
    </div>
  );
}

const MENU_ITEM_HEIGHT = 34;

function BlockMenu(props: {
  at: { x: number; y: number; above: boolean };
  onPick: (type: BlockType, partId?: string) => void;
  onClose: () => void;
}) {
  const { at, onPick, onClose } = props;
  const { parts } = useEditor();
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    menu.current?.querySelector('button')?.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!menu.current?.parentElement?.contains(event.target as Node)) onClose();
    };
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);

  return (
    <div
      className={at.above ? 'fc-menu above' : 'fc-menu'}
      style={{ left: at.x, top: at.y }}
      role="menu"
      ref={menu}
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
    >
      {BLOCK_TYPES.map((type) => (
        <MenuItem key={type} category={BLOCK_INFO[type].category} onPick={() => onPick(type)}>
          {BLOCK_INFO[type].name}
        </MenuItem>
      ))}
      {partsWithActions(parts).map((part) => (
        <MenuItem key={part.id} category="device" onPick={() => onPick('partAction', part.id)}>
          {part.name}
        </MenuItem>
      ))}
    </div>
  );
}

function MenuItem(props: { category: Category; onPick: () => void; children: string }) {
  return (
    <button
      role="menuitem"
      className={`fc-menu-item ${props.category}`}
      onClick={(event) => {
        // Otherwise the click reaches the flowchart background, which clears the new block's selection.
        event.stopPropagation();
        props.onPick();
      }}
    >
      {props.children}
    </button>
  );
}

/** A block and, for If and loops, the blocks inside it. `place` ("<list>#<index>") is where it sits. */
function BlockView({ block, place }: { block: Block; place: string }) {
  const branches = childLists(block);
  if (block.type === 'if') {
    return (
      <div className="fc-if" data-place={place}>
        <BlockShell block={block} shape="decision" />
        <div className="fc-line" />
        <div className="fc-branches">
          {branches.map(([list, blocks], i) => (
            <div className="fc-branch" key={list}>
              <span className="fc-branch-label">{i === 0 ? 'Yes' : 'No'}</span>
              <Sequence list={list} blocks={blocks} />
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (block.type === 'repeat' || block.type === 'while') {
    const [[list, blocks]] = branches;
    return (
      <div className="fc-loop" data-place={place}>
        <BlockShell block={block} shape={block.type === 'while' ? 'decision' : 'box'} />
        <div className="fc-loop-body">
          <Sequence list={list} blocks={blocks} />
        </div>
        <div className="fc-loop-back" aria-hidden="true">
          ↻ back to {block.type === 'while' ? 'the check' : 'the count'}
        </div>
      </div>
    );
  }
  return <BlockShell block={block} shape="box" place={place} />;
}

/**
 * A block's own shape: what it says, its settings while selected, and its problem if it has one. Beside it, a
 * breakpoint toggle; while the flowchart runs, the running block is highlighted.
 */
function BlockShell({ block, shape, place }: { block: Block; shape: 'box' | 'decision'; place?: string }) {
  const { problems, selected, select, remove, startDrag, drag, parts, running, breakpoints, toggleBreakpoint } = useEditor();
  const info = BLOCK_INFO[block.type];
  const isSelected = selected === block.id;
  const problem = problems.blocks.get(block.id);
  const moving = drag?.payload.kind === 'move' && drag.payload.id === block.id;
  const isCurrent = running?.block === block.id;
  const hasBreakpoint = breakpoints.has(block.id);
  const element = useRef<HTMLDivElement>(null);

  // When stepping, keep the block that's about to run in view.
  useEffect(() => {
    if (isCurrent && running?.paused) element.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [isCurrent, running?.paused]);

  return (
    <div className="fc-block-wrap" data-place={place}>
      <button
        className={hasBreakpoint ? 'fc-breakpoint set' : 'fc-breakpoint'}
        aria-label={`Pause before this ${info.name} block`}
        aria-pressed={hasBreakpoint}
        title={hasBreakpoint ? 'Breakpoint: the program pauses here. Click to remove.' : 'Click to pause here (breakpoint)'}
        onClick={(event) => {
          event.stopPropagation();
          toggleBreakpoint(block.id);
        }}
      />
      <div
        ref={element}
        className={[
          'fc-block',
          shape,
          info.category,
          isSelected && 'selected',
          problem && 'has-problem',
          moving && 'moving',
          isCurrent && (running?.paused ? 'current paused' : 'current'),
        ]
          .filter(Boolean)
          .join(' ')}
        aria-current={isCurrent ? 'step' : undefined}
        tabIndex={0}
        role="group"
        aria-label={`${info.name} block`}
        onPointerDown={(event) => startDrag(event, { kind: 'move', id: block.id }, info.name)}
        onClick={(event) => {
          event.stopPropagation();
          select(block.id);
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Delete' || event.key === 'Backspace') remove(block.id);
          if (event.key === 'Enter') select(block.id);
        }}
      >
        {isSelected ? <BlockFields block={block} /> : <span className="fc-summary">{summary(block, parts)}</span>}
        {isSelected && (
          <button className="fc-delete" aria-label={`Delete ${info.name} block`} onClick={() => remove(block.id)}>
            ×
          </button>
        )}
      </div>
      {problem && <p className="fc-problem">{problem}</p>}
    </div>
  );
}

function summary(block: Block, parts: readonly PartConfig[]): string {
  switch (block.type) {
    case 'partAction': {
      const part = parts.find((p) => p.id === block.partId);
      const action = part && PART_CODE[part.kind].actions.find((a) => a.id === block.action);
      if (!part || !action) return '(removed part)';
      const typed = action.summary?.(block.settings) ?? [action.label, ...Object.values(block.settings)].join(' ');
      return `${part.name}: ${typed}`;
    }
    case 'writePin':
      return `Set pin ${block.pin} ${block.level}`;
    case 'delay':
      return `Wait ${block.milliseconds || '…'} ms`;
    case 'setVariable':
      return `${block.variable || '(variable)'} = ${block.value || '…'}`;
    case 'if':
      return `${block.condition || 'condition'} ?`;
    case 'repeat':
      return `Repeat ${block.times || '…'} times`;
    case 'while':
      return `While ${block.condition || 'condition'}`;
    case 'print':
      return `Print ${block.text || '…'}${block.newLine ? '' : ' (no new line)'}`;
  }
}

function BlockFields({ block }: { block: Block }) {
  const { pins, chart, update } = useEditor();
  const set = (change: Partial<Block>) => update(block.id, (old) => ({ ...old, ...change }) as Block);

  switch (block.type) {
    case 'partAction':
      return <PartActionFields block={block} />;
    case 'writePin':
      return (
        <span className="fc-fields">
          Set pin
          <select aria-label="Pin" value={block.pin} onChange={(e) => set({ pin: e.target.value })}>
            {!pins.some((pin) => pin.name === block.pin) && <option value={block.pin}>{block.pin}</option>}
            {pins
              .filter((pin) => pin.digital)
              .map((pin) => (
                <option key={pin.name} value={pin.name}>
                  {pin.name}
                </option>
              ))}
          </select>
          <select aria-label="Level" value={block.level} onChange={(e) => set({ level: e.target.value as 'HIGH' | 'LOW' })}>
            <option value="HIGH">HIGH</option>
            <option value="LOW">LOW</option>
          </select>
        </span>
      );
    case 'delay':
      return (
        <span className="fc-fields">
          Wait
          <ExpressionInput label="Milliseconds" value={block.milliseconds} onChange={(milliseconds) => set({ milliseconds })} />
          ms
        </span>
      );
    case 'setVariable':
      return (
        <span className="fc-fields">
          <select aria-label="Variable" value={block.variable} onChange={(e) => set({ variable: e.target.value })}>
            {!chart.variables.some((v) => v.name === block.variable) && <option value={block.variable}>{block.variable || 'Choose…'}</option>}
            {chart.variables.map((variable) => (
              <option key={variable.name} value={variable.name}>
                {variable.name}
              </option>
            ))}
          </select>
          =
          <ExpressionInput label="Value" value={block.value} onChange={(value) => set({ value })} />
        </span>
      );
    case 'if':
      return (
        <span className="fc-fields">
          If
          <ExpressionInput label="Condition" value={block.condition} onChange={(condition) => set({ condition })} wide />?
        </span>
      );
    case 'repeat':
      return (
        <span className="fc-fields">
          Repeat
          <ExpressionInput label="Times" value={block.times} onChange={(times) => set({ times })} />
          times
        </span>
      );
    case 'while':
      return (
        <span className="fc-fields">
          While
          <ExpressionInput label="Condition" value={block.condition} onChange={(condition) => set({ condition })} wide />
        </span>
      );
    case 'print':
      return (
        <span className="fc-fields">
          Print
          <ExpressionInput label="Text or value" value={block.text} onChange={(text) => set({ text })} wide />
          <label className="fc-setting">
            <input type="checkbox" checked={block.newLine} onChange={(e) => set({ newLine: e.target.checked })} />
            then a new line
          </label>
        </span>
      );
  }
}

function PartActionFields({ block }: { block: PartActionBlock }) {
  const { parts, update } = useEditor();
  const choices = partsWithActions(parts);
  const part = parts.find((p) => p.id === block.partId);
  const actions = part ? PART_CODE[part.kind].actions : [];
  const action = actions.find((a) => a.id === block.action);

  /** Switches to another part or action, keeping settings that both have. */
  const choose = (partId: string, actionId?: string) => {
    const nextPart = parts.find((p) => p.id === partId)!;
    const nextActions = PART_CODE[nextPart.kind].actions;
    const nextAction = nextActions.find((a) => a.id === actionId) ?? nextActions.find((a) => a.id === block.action) ?? nextActions[0];
    const settings = Object.fromEntries(nextAction.settings.map((s) => [s.id, block.settings[s.id] ?? s.initial]));
    update(block.id, () => ({ ...block, partId, action: nextAction.id, settings }));
  };

  return (
    <span className="fc-fields">
      <select aria-label="Part" value={block.partId} onChange={(e) => choose(e.target.value)}>
        {!part && <option value={block.partId}>(removed part)</option>}
        {choices.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      {part && (
        <select aria-label="Action" value={block.action} onChange={(e) => choose(part.id, e.target.value)}>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      )}
      {action?.settings.map((setting) => (
        <label key={setting.id} className="fc-setting">
          {setting.label}
          <ExpressionInput
            label={setting.label}
            value={block.settings[setting.id] ?? ''}
            wide={setting.kind === 'text'}
            onChange={(text) => update(block.id, () => ({ ...block, settings: { ...block.settings, [setting.id]: text } }))}
          />
        </label>
      ))}
    </span>
  );
}

function ExpressionInput(props: { label: string; value: string; onChange: (value: string) => void; wide?: boolean }) {
  return (
    <input
      className={props.wide ? 'fc-expression wide' : 'fc-expression'}
      aria-label={props.label}
      value={props.value}
      spellCheck={false}
      autoCapitalize="off"
      autoComplete="off"
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}
