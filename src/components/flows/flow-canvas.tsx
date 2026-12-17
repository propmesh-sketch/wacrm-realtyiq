'use client';

/**
 * Canvas view of a flow: the easy, drag-and-drop builder.
 *
 *   - Left sidebar of blocks: drag one onto the canvas, or click it to
 *     attach it after the selected step (or drop it at the centre).
 *   - The trigger is the first card ("When this flow starts"); clicking
 *     it opens the trigger settings.
 *   - Cards read like WhatsApp: the message bubble, buttons/rows as
 *     pills, each with its own connector and a "+" to add the next step
 *     already wired to that option.
 *   - Click a card to edit it in a side sheet (no technical ids shown).
 *   - Drag between connectors to rewire; Delete removes a step and
 *     clears every link pointing to it.
 *   - Left-to-right dagre layout for flows without saved positions;
 *     "Tidy up" re-runs it.
 *
 * Shares `BuilderState` with the list view through `useFlowEditor()`,
 * so toggling Canvas/List never loses unsaved edits.
 */

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  applyNodeChanges,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Connection,
  type Node as RfNode,
  type Edge as RfEdge,
  type NodeChange,
  type NodeProps,
  type OnNodeDrag,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Paperclip, Pencil, Play, Plus, Trash2, Wand2 } from 'lucide-react';

import { useTranslations } from 'next-intl';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  applyEdgeConnection,
  deriveCanvasEdges,
  outgoingSlots,
} from '@/lib/flows/edges';
import { autoLayout, shouldAutoLayout } from '@/lib/flows/layout';
import {
  NodeIconChip,
  groupNodeTypesByCategory,
  nodeColors,
  summarizeNode,
  type BuilderNode,
  type NodeType,
} from './shared';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useFlowEditor } from './flow-editor-state';
import { NodeConfigForm } from './forms/node-config-form';
import { TriggerPanel } from './flow-builder';
import { TestPhone } from './test-phone';

// React-Flow node `data` payload — the bits our custom renderer needs.
interface NodeData extends Record<string, unknown> {
  node: BuilderNode;
  /** Outgoing slot ids that already have an arrow. Empty slots get a
   *  "+" button so the next step can be added without dragging. */
  connected: string[];
  /** Validator's "look here" pulse — flashes the card border for
   *  ~1.6s. Drives a CSS animation, doesn't change layout. */
  isFlashed: boolean;
  /** Validator errors on this node — a red dot on the card. */
  hasIssues: boolean;
}

const NODE_WIDTH = 280;
// Best-effort default; actual height varies by message length but
// dagre needs SOMETHING to compute rank spacing.
const NODE_HEIGHT = 110;
const SLOT_ROW_HEIGHT = 34;
/** Horizontal gap the "+" / click-to-add path leaves between cards. */
const NEW_NODE_GAP = 110;
/** Smallest zoom the editor opens at; below this card text is too small to read. */
const READABLE_ZOOM = 0.9;

/** Cards with option rows (buttons, lists, conditions) grow per row. */
function layoutHeight(node: BuilderNode): number {
  const slots = outgoingSlots(node).length;
  const text = typeof node.config.text === 'string' ? node.config.text.length : 0;
  return NODE_HEIGHT + Math.min(80, Math.floor(text / 40) * 16) + (slots > 1 ? slots * SLOT_ROW_HEIGHT : 0);
}

/** Every block the palette and "+" menu offer. `start` is the trigger
 *  card — it's added for the user, never picked. */
const BLOCK_TYPES: NodeType[] = [
  'send_message',
  'send_buttons',
  'send_list',
  'send_media',
  'collect_input',
  'condition',
  'set_tag',
  'update_contact',
  'create_deal',
  'send_webhook',
  'handoff',
  'end',
];

const DRAG_MIME = 'application/x-wacrm-flow-block';

// Card actions live in context because React-Flow renders the cards,
// not us — props can't reach them.
interface CanvasActions {
  addAfter: (sourceKey: string, slotId: string, type: NodeType) => void;
  remove: (key: string) => void;
}
const CanvasActionsContext = createContext<CanvasActions | null>(null);
function useCanvasActions(): CanvasActions {
  const ctx = useContext(CanvasActionsContext);
  if (!ctx) throw new Error('useCanvasActions outside FlowCanvas');
  return ctx;
}

// Echo the design's green/red branch ports for the condition node's
// true / false slots; every other slot inherits the node's own hue.
function slotColor(nodeType: NodeType, slotId: string, fallback: string) {
  if (nodeType === 'condition' && slotId === 'true') {
    return nodeColors('start').solid;
  }
  if (nodeType === 'condition' && slotId === 'false') {
    return nodeColors('handoff').solid;
  }
  return fallback;
}

// ============================================================
// Block picker — the same grouped list in the "+" menus.
// ============================================================

function BlockMenuItems({
  onPick,
  t,
}: {
  onPick: (type: NodeType) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  return (
    <>
      {groupNodeTypesByCategory(BLOCK_TYPES).map((group, i) => (
        // DropdownMenuGroup is REQUIRED: DropdownMenuLabel is base-ui's
        // Menu.GroupLabel, which throws without a Menu.Group (issue #336).
        <Fragment key={group.id}>
          {i > 0 && <DropdownMenuSeparator />}
          <DropdownMenuGroup>
            <DropdownMenuLabel className="text-muted-foreground px-2 py-1.5 text-[11px] font-semibold tracking-wider uppercase">
              {t(`categories.${group.id}`)}
            </DropdownMenuLabel>
            {group.types.map((type) => (
              <DropdownMenuItem key={type} onClick={() => onPick(type)} className="gap-3 py-2">
                <NodeIconChip type={type} size={28} iconSize={16} className="rounded-md" />
                <span className="flex flex-col">
                  <span className="text-popover-foreground text-[13px] font-semibold">
                    {t(`nodes.${type}.label`)}
                  </span>
                  <span className="text-muted-foreground text-[11.5px]">
                    {t(`nodes.${type}.blurb`)}
                  </span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        </Fragment>
      ))}
    </>
  );
}

/** Round "+" next to an empty output: pick a block, it's added and
 *  wired to this output in one step. */
function AddNextButton({
  sourceKey,
  slotId,
  className,
}: {
  sourceKey: string;
  slotId: string;
  className?: string;
}) {
  const t = useTranslations('Flows.builder');
  const { addAfter } = useCanvasActions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t('addNextStep')}
        title={t('addNextStep')}
        data-card-action
        className={cn(
          'nodrag nopan bg-primary text-primary-foreground hover:bg-primary-hover flex h-6 w-6 items-center justify-center rounded-full shadow-md transition-transform hover:scale-110',
          className
        )}
      >
        <Plus className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="border-border bg-popover w-[268px] p-1.5">
        <BlockMenuItems onPick={(type) => addAfter(sourceKey, slotId, type)} t={t} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ============================================================
// Card bodies — show what the customer will actually see, as a
// WhatsApp-style bubble, so a flow reads like the chat it produces.
// ============================================================

function Bubble({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-muted text-foreground mt-2.5 rounded-lg rounded-tl-sm px-3 py-2 text-[12.5px] leading-snug whitespace-pre-wrap break-words">
      {children}
    </div>
  );
}

function Placeholder({ children }: { children: React.ReactNode }) {
  return <div className="text-muted-foreground mt-2.5 text-[12px] italic">{children}</div>;
}

// Clicks bubble to the card, which opens the trigger sheet; the button just makes that discoverable.
function EditTriggerButton({ t }: { t: ReturnType<typeof useTranslations> }) {
  return (
    <button
      type="button"
      className="mt-3 inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 px-2.5 py-1 text-[12px] font-medium text-emerald-300 hover:bg-emerald-500/10"
    >
      <Pencil className="size-3.5" />
      {t('editTrigger')}
    </button>
  );
}

function TriggerSummary({ t }: { t: ReturnType<typeof useTranslations> }) {
  const { state } = useFlowEditor();
  if (state.trigger_type === 'keyword') {
    const keywords = Array.isArray(state.trigger_config.keywords)
      ? (state.trigger_config.keywords as string[])
      : [];
    return (
      <>
        <div className="text-muted-foreground mt-2 text-[12px]">
          {t(
            ({ exact: 'triggerCardKeywordExact', word: 'triggerCardKeywordWord', starts_with: 'triggerCardKeywordStarts' } as Record<string, string>)[
              state.trigger_config.match_type as string
            ] ?? 'triggerCardKeyword',
          )}
        </div>
        {keywords.length > 0 ? (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {keywords.map((k) => (
              <span key={k} className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11.5px] font-medium text-emerald-300">
                {k}
              </span>
            ))}
          </div>
        ) : (
          <Placeholder>{t('triggerCardNoKeywords')}</Placeholder>
        )}
        <EditTriggerButton t={t} />
      </>
    );
  }
  return (
    <>
      <div className="text-foreground mt-2 text-[12.5px]">
        {state.trigger_type === 'first_inbound_message' ? t('triggerFirstInboundTitle') : t('triggerManualTitle')}
      </div>
      <EditTriggerButton t={t} />
    </>
  );
}

function CardBody({ node, t }: { node: BuilderNode; t: ReturnType<typeof useTranslations> }) {
  const tSummary = useTranslations('Flows.summary');
  const cfg = node.config;
  const str = (k: string) => (typeof cfg[k] === 'string' ? (cfg[k] as string) : '');
  switch (node.node_type) {
    case 'start':
      return <TriggerSummary t={t} />;
    case 'send_message':
    case 'send_buttons':
    case 'send_list':
      return str('text') ? <Bubble>{str('text')}</Bubble> : <Placeholder>{t('cardEmptyMessage')}</Placeholder>;
    case 'collect_input':
      return (
        <>
          {str('prompt_text') ? <Bubble>{str('prompt_text')}</Bubble> : <Placeholder>{t('cardEmptyQuestion')}</Placeholder>}
          {str('var_key') && (
            <div className="text-muted-foreground mt-1.5 text-[11.5px]">
              {t('cardSavesAs')} <code className="bg-muted rounded px-1">{str('var_key')}</code>
            </div>
          )}
        </>
      );
    case 'send_media': {
      const name = str('filename') || str('media_url').split('/').pop() || '';
      return (
        <>
          <div className="bg-muted mt-2.5 flex items-center gap-2 rounded-lg px-3 py-2 text-[12px]">
            <Paperclip className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{name || t('cardNoFile')}</span>
          </div>
          {str('caption') && <div className="text-muted-foreground mt-1.5 line-clamp-2 text-[12px]">{str('caption')}</div>}
        </>
      );
    }
    case 'end':
      return <Placeholder>{t('cardEnd')}</Placeholder>;
    default: {
      const summary = summarizeNode(node, tSummary);
      return summary ? (
        <div className="text-muted-foreground mt-2 line-clamp-3 text-[12.5px]">{summary}</div>
      ) : (
        <Placeholder>{t('cardClickToSetUp')}</Placeholder>
      );
    }
  }
}

function FlowNodeCard({ data, selected }: NodeProps) {
  const t = useTranslations('Flows.builder');
  const { node, connected, isFlashed, hasIssues } = data as NodeData;
  const { remove } = useCanvasActions();
  const c = nodeColors(node.node_type);
  const slots = outgoingSlots(node);
  const isTrigger = node.node_type === 'start';
  const isMultiSlot = slots.length > 1;
  const isConnected = (id: string) => connected.includes(id);
  return (
    <div
      style={
        {
          '--nc': c.solid,
          '--nc-ring': c.ring,
          width: NODE_WIDTH,
          borderColor: selected ? c.solid : undefined,
          boxShadow: selected ? `0 0 0 1px ${c.solid}, 0 14px 36px -12px ${c.ring}` : undefined,
        } as React.CSSProperties
      }
      className={cn(
        'group bg-card relative rounded-2xl border text-left shadow-[0_4px_14px_rgba(0,0,0,0.25)] transition-[box-shadow,border-color]',
        selected ? 'border-[var(--nc)]' : 'border-border hover:border-[var(--nc-ring)]',
        isFlashed && '!border-amber-400 ring-2 ring-amber-400/60'
      )}
    >
      {!isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!bg-card !h-3.5 !w-3.5 !border-2 !border-[var(--nc)]"
        />
      )}

      {/* Header strip in the block's colour, so the type reads at a glance. */}
      <div
        className="flex items-center gap-2 rounded-t-2xl px-3.5 py-2.5"
        style={{ background: c.soft }}
      >
        <NodeIconChip type={node.node_type} size={26} iconSize={15} className="bg-card rounded-md" />
        <span className="text-foreground truncate text-[13px] font-semibold">
          {isTrigger ? t('triggerCardTitle') : t(`nodes.${node.node_type}.label`)}
        </span>
        {hasIssues && (
          <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" title={t('cardHasIssues')} />
        )}
        {!isTrigger && (
          <button
            type="button"
            aria-label={t('deleteNode')}
            title={t('deleteNode')}
            data-card-action
            onClick={(e) => {
              e.stopPropagation();
              remove(node.node_key);
            }}
            className="nodrag text-muted-foreground ml-auto rounded p-1 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-red-500/15 hover:text-red-400 focus:opacity-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="px-3.5 pb-3.5">
        <CardBody node={node} t={t} />

        {isMultiSlot && (
          <div className="mt-2.5 flex flex-col gap-1.5">
            {slots.map((slot) => {
              const color = slotColor(node.node_type, slot.id, c.solid);
              const label =
                node.node_type === 'condition'
                  ? slot.id === 'true'
                    ? t('branchYes')
                    : t('branchNo')
                  : slot.label;
              return (
                <div
                  key={slot.id}
                  className="border-border text-foreground relative flex h-8 items-center justify-center rounded-lg border text-[12.5px] font-medium"
                  style={{ color: node.node_type === 'condition' ? color : undefined }}
                >
                  <span className="truncate px-6" title={label}>
                    {label}
                  </span>
                  <Handle
                    type="source"
                    id={slot.id}
                    position={Position.Right}
                    style={{ borderColor: color, background: isConnected(slot.id) ? color : 'var(--card)' }}
                    className="!h-3.5 !w-3.5 !border-2 !right-[-22px]"
                  />
                  {!isConnected(slot.id) && (
                    <AddNextButton sourceKey={node.node_key} slotId={slot.id} className="absolute right-[-58px]" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!isMultiSlot && slots.length === 1 && (
        <>
          <Handle
            type="source"
            id={slots[0].id}
            position={Position.Right}
            style={{ borderColor: c.solid, background: isConnected(slots[0].id) ? c.solid : 'var(--card)' }}
            className="!h-3.5 !w-3.5 !border-2"
          />
          {!isConnected(slots[0].id) && (
            <AddNextButton
              sourceKey={node.node_key}
              slotId={slots[0].id}
              className="absolute top-1/2 right-[-44px] -translate-y-1/2"
            />
          )}
        </>
      )}
    </div>
  );
}

const NODE_TYPES = { flow: FlowNodeCard };

// ============================================================
// Root canvas
// ============================================================

/**
 * Outer wrapper provides the React-Flow context to the inner body,
 * so `useReactFlow()` works from anywhere in `FlowCanvasInner`.
 */
export function FlowCanvas() {
  return (
    <ReactFlowProvider>
      <FlowCanvasInner />
    </ReactFlowProvider>
  );
}

function FlowCanvasInner() {
  const t = useTranslations('Flows.builder');
  const {
    state,
    addNode,
    updateNodeConfig,
    updateNodePosition,
    updateNodePositions,
    removeNode,
    flashKey,
    issues,
  } = useFlowEditor();
  const reactFlow = useReactFlow();
  const builderNodes = state.nodes;

  // Side-panel state — which node's form is open.
  const [selectedNodeKey, setSelectedNodeKey] = useState<string | null>(null);
  const ignoreNodeClicksUntil = useRef(0);
  const selectedNode = useMemo(
    () => (selectedNodeKey ? (builderNodes.find((n) => n.node_key === selectedNodeKey) ?? null) : null),
    [selectedNodeKey, builderNodes]
  );

  const canvasEdges = useMemo(() => deriveCanvasEdges(builderNodes), [builderNodes]);

  const layout = useCallback(
    (nodes: BuilderNode[]) =>
      autoLayout(
        nodes.map((n) => ({ id: n.node_key, width: NODE_WIDTH, height: layoutHeight(n) })),
        deriveCanvasEdges(nodes).map((e) => ({ source: e.source, target: e.target })),
        // Left-to-right like a chat timeline; outputs sit on the right
        // edge, so arrows never double back over the cards.
        { direction: 'LR', rankSep: 130, nodeSep: 50 }
      ),
    []
  );

  const autoLayoutPositions = useMemo(
    () => (shouldAutoLayout(builderNodes) ? layout(builderNodes) : null),
    [builderNodes, layout]
  );

  // If dagre had to place an all-zero flow, persist the generated
  // positions into editor state once, or the next drag would save only
  // the dragged node and the rest would snap back to (0,0).
  const persistedAutoLayoutRef = useRef(false);
  useEffect(() => {
    if (!autoLayoutPositions || persistedAutoLayoutRef.current) return;
    persistedAutoLayoutRef.current = true;
    updateNodePositions(Object.fromEntries([...autoLayoutPositions]));
  }, [autoLayoutPositions, updateNodePositions]);

  const issueKeys = useMemo(
    () => new Set(issues.filter((i) => i.severity === 'error' && i.node_key).map((i) => i.node_key!)),
    [issues]
  );

  const derivedRfNodes = useMemo(() => {
    const connectedBy = new Map<string, string[]>();
    for (const e of canvasEdges) {
      connectedBy.set(e.source, [...(connectedBy.get(e.source) ?? []), e.sourceHandle]);
    }
    return builderNodes.map<RfNode<NodeData>>((n) => {
      const fallback = autoLayoutPositions?.get(n.node_key);
      return {
        id: n.node_key,
        type: 'flow',
        // The trigger card can't be deleted from the canvas: every flow needs one.
        deletable: n.node_type !== 'start',
        position: { x: fallback?.x ?? n.position_x ?? 0, y: fallback?.y ?? n.position_y ?? 0 },
        data: {
          node: n,
          connected: connectedBy.get(n.node_key) ?? [],
          isFlashed: n.node_key === flashKey,
          hasIssues: issueKeys.has(n.node_key),
        },
      };
    });
  }, [builderNodes, canvasEdges, flashKey, autoLayoutPositions, issueKeys]);

  const [rfNodes, setRfNodes] = useState<RfNode<NodeData>[]>(derivedRfNodes);
  useEffect(() => {
    setRfNodes(derivedRfNodes);
  }, [derivedRfNodes]);

  const rfEdges = useMemo(
    () =>
      canvasEdges.map<RfEdge>((e) => {
        const source = builderNodes.find((n) => n.node_key === e.source);
        const color = source
          ? slotColor(source.node_type, e.sourceHandle, nodeColors(source.node_type).solid)
          : 'var(--border)';
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle,
          type: 'default',
          // Option rows already carry their own label on the card.
          style: { stroke: color, strokeWidth: 2 },
          markerEnd: { type: MarkerType.ArrowClosed, color, width: 16, height: 16 },
        };
      }),
    [canvasEdges, builderNodes]
  );

  const handleNodesChange = useCallback((changes: NodeChange<RfNode<NodeData>>[]) => {
    setRfNodes((nodes) => applyNodeChanges(changes, nodes));
  }, []);

  // Write the final coordinate back once on release (not every tick).
  const handleNodeDragStop = useCallback<OnNodeDrag<RfNode<NodeData>>>(
    (_event, node) => {
      updateNodePosition(node.id, node.position.x, node.position.y);
    },
    [updateNodePosition]
  );

  // Pan to the flashed node when the validator panel requests one.
  useEffect(() => {
    if (!flashKey) return;
    const node = builderNodes.find((n) => n.node_key === flashKey);
    if (!node) return;
    reactFlow.setCenter((node.position_x ?? 0) + NODE_WIDTH / 2, (node.position_y ?? 0) + NODE_HEIGHT / 2, {
      zoom: reactFlow.getZoom(),
      duration: 400,
    });
  }, [flashKey, builderNodes, reactFlow]);

  const handleNodeClick = useCallback((event: React.MouseEvent, node: RfNode<NodeData>) => {
    // The "+" and delete buttons live on the card; their clicks are not
    // a request to open the card's editor.
    if ((event.target as HTMLElement).closest('[data-card-action]')) return;
    // Picking from a "+" menu closes it, and the same click can land on
    // the card under the menu — don't let that steal the new block's editor.
    if (Date.now() < ignoreNodeClicksUntil.current) return;
    setSelectedNodeKey(node.id);
  }, []);

  /** Wire `slotId` on `sourceKey` to `targetKey` (no self-loops). */
  const connect = useCallback(
    (sourceKey: string, slotId: string, targetKey: string) => {
      if (sourceKey === targetKey) return;
      const sourceNode = builderNodes.find((n) => n.node_key === sourceKey);
      if (!sourceNode) return;
      const patch = applyEdgeConnection(sourceNode, slotId, targetKey);
      if (patch) updateNodeConfig(sourceKey, patch);
    },
    [builderNodes, updateNodeConfig]
  );

  const handleConnect = useCallback(
    (c: Connection) => {
      if (c.source && c.target && c.sourceHandle) connect(c.source, c.sourceHandle, c.target);
    },
    [connect]
  );

  /** Add a block, place it, and open its editor. */
  const placeNew = useCallback(
    (type: NodeType, x: number, y: number) => {
      const key = addNode(type);
      updateNodePosition(key, x, y);
      setSelectedNodeKey(key);
      ignoreNodeClicksUntil.current = Date.now() + 400;
      return key;
    },
    [addNode, updateNodePosition]
  );

  // "+" on an output: new block to the right of the card, level with
  // the option it hangs off, and wired to it.
  const addAfter = useCallback(
    (sourceKey: string, slotId: string, type: NodeType) => {
      const source = builderNodes.find((n) => n.node_key === sourceKey);
      if (!source) return;
      const rf = reactFlow.getNode(sourceKey);
      const slots = outgoingSlots(source);
      const index = Math.max(0, slots.findIndex((s) => s.id === slotId));
      const x = (rf?.position.x ?? source.position_x ?? 0) + NODE_WIDTH + NEW_NODE_GAP;
      const y = (rf?.position.y ?? source.position_y ?? 0) + (slots.length > 1 ? index * (NODE_HEIGHT + 40) : 0);
      const key = placeNew(type, x, y);
      connect(sourceKey, slotId, key);
    },
    [builderNodes, reactFlow, placeNew, connect]
  );

  const remove = useCallback(
    (key: string) => {
      removeNode(key);
      setSelectedNodeKey((k) => (k === key ? null : k));
    },
    [removeNode]
  );

  // Palette click: hang the block off the selected card's first free
  // output when there is one, else drop it in the middle of the view.
  const addFromPalette = useCallback(
    (type: NodeType) => {
      const anchor = selectedNodeKey
        ? (rfNodes.find((n) => n.id === selectedNodeKey) ?? null)
        : null;
      const free = anchor
        ? outgoingSlots(anchor.data.node).find((s) => !anchor.data.connected.includes(s.id))
        : undefined;
      if (anchor && free) return addAfter(anchor.id, free.id, type);
      const root = document.querySelector('.react-flow') as HTMLElement | null;
      const rect = root?.getBoundingClientRect();
      const center = rect
        ? reactFlow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
        : { x: 0, y: 0 };
      placeNew(type, center.x - NODE_WIDTH / 2, center.y - NODE_HEIGHT / 2);
    },
    [selectedNodeKey, rfNodes, addAfter, placeNew, reactFlow]
  );

  // Palette drag-and-drop onto the canvas.
  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (e.dataTransfer.types.includes(DRAG_MIME)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
    }
  }, []);
  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      const type = e.dataTransfer.getData(DRAG_MIME) as NodeType;
      if (!type || !BLOCK_TYPES.includes(type)) return;
      e.preventDefault();
      const pos = reactFlow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      placeNew(type, pos.x - NODE_WIDTH / 2, pos.y - 20);
    },
    [reactFlow, placeNew]
  );

  const handleNodesDelete = useCallback(
    (deleted: RfNode<NodeData>[]) => {
      for (const n of deleted) remove(n.id);
    },
    [remove]
  );

  // Edges are derived from configs, so deleting one clears its slot.
  const handleEdgesDelete = useCallback(
    (deleted: RfEdge[]) => {
      for (const e of deleted) {
        if (!e.sourceHandle) continue;
        const sourceNode = builderNodes.find((n) => n.node_key === e.source);
        if (!sourceNode) continue;
        const patch = applyEdgeConnection(sourceNode, e.sourceHandle, '');
        if (patch) updateNodeConfig(e.source, patch);
      }
    },
    [builderNodes, updateNodeConfig]
  );

  const onSelectedUpdateConfig = useCallback(
    (patch: Record<string, unknown>) => {
      if (selectedNodeKey) updateNodeConfig(selectedNodeKey, patch);
    },
    [selectedNodeKey, updateNodeConfig]
  );

  // Open the whole flow when it fits at a readable size; a bigger flow
  // opens at reading zoom on the trigger card instead of shrinking
  // every card to a speck.
  const openAtTrigger = useCallback(async () => {
    await reactFlow.fitView({ padding: 0.15, maxZoom: 1 });
    if (reactFlow.getZoom() >= READABLE_ZOOM) return;
    const trigger = reactFlow.getNodes().find((n) => (n.data as NodeData).node.node_type === 'start');
    const root = document.querySelector('.react-flow') as HTMLElement | null;
    if (!trigger || !root) return;
    const { height } = root.getBoundingClientRect();
    reactFlow.setViewport({
      x: 48 - trigger.position.x * READABLE_ZOOM,
      y: height / 3 - trigger.position.y * READABLE_ZOOM,
      zoom: READABLE_ZOOM,
    });
  }, [reactFlow]);

  // Re-run the automatic layout over the whole flow.
  const [testing, setTesting] = useState(false);

  const tidyUp = useCallback(() => {
    updateNodePositions(Object.fromEntries([...layout(builderNodes)]));
    // Positions changed under React-Flow; refit once they've rendered.
    requestAnimationFrame(() => void openAtTrigger());
  }, [layout, builderNodes, updateNodePositions, openAtTrigger]);

  // Card sizes are only known once React-Flow has measured them.
  const nodesInitialized = useNodesInitialized();
  const openedRef = useRef(false);
  useEffect(() => {
    if (!nodesInitialized || openedRef.current) return;
    openedRef.current = true;
    void openAtTrigger();
  }, [nodesInitialized, openAtTrigger]);

  const actions = useMemo<CanvasActions>(() => ({ addAfter, remove }), [addAfter, remove]);
  const hasTrigger = builderNodes.some((n) => n.node_type === 'start');

  return (
    <CanvasActionsContext.Provider value={actions}>
      <div className="flex h-full w-full overflow-hidden">
        <BlockPalette onAdd={addFromPalette} t={t} />
        <div className="relative h-full min-w-0 flex-1" onDragOver={handleDragOver} onDrop={handleDrop}>
          {!hasTrigger ? (
            <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-3 text-sm">
              <p>{t('canvasEmpty')}</p>
              <Button onClick={() => placeNew('start', 0, 0)}>
                <Plus className="h-4 w-4" />
                {t('canvasStartHere')}
              </Button>
            </div>
          ) : (
            <ReactFlow
              nodes={rfNodes}
              edges={rfEdges}
              nodeTypes={NODE_TYPES}
              proOptions={{ hideAttribution: true }}
              onNodesChange={handleNodesChange}
              onNodeDragStop={handleNodeDragStop}
              onNodeClick={handleNodeClick}
              onPaneClick={() => setSelectedNodeKey(null)}
              onConnect={handleConnect}
              onNodesDelete={handleNodesDelete}
              onEdgesDelete={handleEdgesDelete}
              deleteKeyCode={['Backspace', 'Delete']}
              connectionLineStyle={{ strokeWidth: 2 }}
              minZoom={0.3}
              maxZoom={1.5}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--border)" />
              <Controls
                className="!border-border !bg-card [&_button]:!border-border [&_button]:!bg-card [&_button:hover]:!bg-muted [&_button_svg]:!fill-foreground !overflow-hidden !rounded-xl !border !shadow-[0_6px_20px_-8px_rgba(0,0,0,0.5)]"
                showInteractive={false}
              />
              <Panel position="top-right" className="!top-3 !right-3 flex gap-2">
                <Button variant="outline" size="sm" onClick={tidyUp} className="bg-card">
                  <Wand2 className="h-3.5 w-3.5" />
                  {t('tidyUp')}
                </Button>
                <Button size="sm" onClick={() => setTesting(true)}>
                  <Play className="h-3.5 w-3.5" />
                  {t('testFlow')}
                </Button>
              </Panel>
            </ReactFlow>
          )}
        </div>
      </div>

      <NodeEditSheet
        node={selectedNode}
        allNodes={builderNodes}
        onClose={() => setSelectedNodeKey(null)}
        onUpdateConfig={onSelectedUpdateConfig}
        onDelete={() => selectedNodeKey && remove(selectedNodeKey)}
        t={t}
      />
      {testing && <TestPhone onClose={() => setTesting(false)} />}
    </CanvasActionsContext.Provider>
  );
}

// ============================================================
// Block palette — left sidebar. Drag a block onto the canvas, or
// click it to add it after the selected step.
// ============================================================

function BlockPalette({
  onAdd,
  t,
}: {
  onAdd: (type: NodeType) => void;
  t: ReturnType<typeof useTranslations>;
}) {
  return (
    <aside className="border-border bg-card/60 flex h-full w-[232px] shrink-0 flex-col overflow-y-auto border-r px-3 py-3">
      <p className="text-muted-foreground mb-2 px-1 text-[11.5px] leading-snug">{t('paletteHelp')}</p>
      {groupNodeTypesByCategory(BLOCK_TYPES).map((group) => (
        <div key={group.id} className="mb-3">
          <div className="text-muted-foreground px-1 pb-1.5 text-[10.5px] font-semibold tracking-wider uppercase">
            {t(`categories.${group.id}`)}
          </div>
          <div className="flex flex-col gap-1">
            {group.types.map((type) => (
              <button
                key={type}
                type="button"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_MIME, type);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onClick={() => onAdd(type)}
                title={t(`nodes.${type}.blurb`)}
                className="border-border bg-card hover:border-primary/60 hover:bg-muted flex cursor-grab items-center gap-2.5 rounded-lg border px-2 py-1.5 text-left transition-colors active:cursor-grabbing"
              >
                <NodeIconChip type={type} size={26} iconSize={14} className="rounded-md" />
                <span className="text-foreground truncate text-[12.5px] font-medium">
                  {t(`nodes.${type}.label`)}
                </span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </aside>
  );
}

// ============================================================
// Side panel — opens when a canvas node is clicked. Mounts the
// shared NodeConfigForm dispatcher so edits made here behave
// identically to the list view's per-card editor.
// ============================================================

function NodeEditSheet({
  node,
  allNodes,
  onClose,
  onUpdateConfig,
  onDelete,
  t,
}: {
  node: BuilderNode | null;
  allNodes: BuilderNode[];
  onClose: () => void;
  onUpdateConfig: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
  t: ReturnType<typeof useTranslations>;
}) {
  // Sheet is controlled — opens when a node is selected, closes via
  // Esc / overlay / close button (all delegated to onClose).
  const open = node !== null;
  if (!node) {
    return (
      <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
        <SheetContent side="right" className="w-full sm:max-w-md" />
      </Sheet>
    );
  }
  const isTrigger = node.node_type === 'start';
  const c = nodeColors(node.node_type);
  return (
    <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
      <SheetContent
        side="right"
        className="border-border bg-popover flex w-full flex-col gap-0 border-l p-0 sm:max-w-md"
      >
        <SheetHeader className="border-border flex-row items-center gap-3 space-y-0 border-b px-5 py-4">
          <NodeIconChip type={node.node_type} size={36} iconSize={18} />
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-[15px] font-semibold" style={{ color: c.text }}>
              {isTrigger ? t('triggerCardTitle') : t(`nodes.${node.node_type}.label`)}
            </SheetTitle>
            <SheetDescription className="text-muted-foreground mt-0.5 text-xs">
              {isTrigger ? t('triggerCardHelp') : t(`nodes.${node.node_type}.blurb`)}
            </SheetDescription>
          </div>
        </SheetHeader>

        <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
          {isTrigger ? (
            <TriggerFields />
          ) : (
            <NodeConfigForm node={node} allNodes={allNodes} showAdvanced={false} onUpdateConfig={onUpdateConfig} />
          )}
        </div>

        <SheetFooter className="border-border border-t px-5 py-3 sm:flex-row sm:justify-between">
          <Button variant="default" size="sm" onClick={onClose}>
            {t('done')}
          </Button>
          {!isTrigger && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onDelete}
              className="text-red-400 hover:bg-red-500/10 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('deleteNode')}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** The trigger editor, reused from the list view inside the sheet. */
function TriggerFields() {
  const t = useTranslations('Flows.builder');
  const { state, setState, issues } = useFlowEditor();
  return (
    <TriggerPanel
      state={state}
      setState={setState}
      triggerIssues={issues.filter((i) => i.scope === 'trigger')}
      t={t}
    />
  );
}
