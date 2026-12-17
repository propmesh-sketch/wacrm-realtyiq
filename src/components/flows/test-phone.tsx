'use client';

/**
 * "Test" phone: chat with the flow as a customer would, straight from
 * the builder, using unsaved edits. Nothing is sent to WhatsApp and no
 * CRM data changes; actions show as grey notes instead.
 */

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FileText, List, RotateCcw, SendHorizontal } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { matchesKeywordTrigger } from '@/lib/flows/match';
import { simReply, simStart, type SimEvent, type SimState } from '@/lib/flows/simulate';
import type { KeywordTriggerConfig } from '@/lib/flows/types';
import { useFlowEditor } from './flow-editor-state';

type Line = SimEvent | { who: 'note'; note: 'no_trigger' | 'started' | 'type_to_start' };

// Mounted only while open, so every opening starts a fresh chat with the latest edits.
export function TestPhone({ onClose }: { onClose: () => void }) {
  const t = useTranslations('Flows.builder.test');
  const { state } = useFlowEditor();
  const [lines, setLines] = useState<Line[]>([{ who: 'note', note: 'type_to_start' }]);
  const [sim, setSim] = useState<SimState | null>(null);
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const reset = () => {
    setSim(null);
    setDraft('');
    setLines([{ who: 'note', note: 'type_to_start' }]);
  };
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [lines]);

  const waiting = sim && !sim.done ? state.nodes.find((n) => n.node_key === sim.waitingKey) : undefined;

  function send(text: string) {
    const msg = text.trim();
    if (!msg) return;
    setDraft('');
    if (!sim || sim.done) {
      const starts =
        state.trigger_type !== 'keyword' ||
        matchesKeywordTrigger(msg, state.trigger_config as unknown as KeywordTriggerConfig);
      if (!starts) {
        setLines((l) => [...l, { who: 'user', text: msg }, { who: 'note', note: 'no_trigger' }]);
        return;
      }
      const r = simStart(state.nodes, state.entry_node_id);
      setSim(r.state);
      setLines((l) => [...l, { who: 'user', text: msg }, { who: 'note', note: 'started' }, ...r.events]);
      return;
    }
    const r = simReply(state.nodes, sim, { text: msg });
    setSim(r.state);
    setLines((l) => [...l, ...r.events]);
  }

  function tap(optionIndex: number) {
    if (!sim) return;
    const r = simReply(state.nodes, sim, { optionIndex });
    setSim(r.state);
    setLines((l) => [...l, ...r.events]);
  }

  // Only the newest bot message's options are tappable.
  const lastBot = lines.map((l, i) => (l.who === 'bot' ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  const canTap = !!waiting && (waiting.node_type === 'send_buttons' || waiting.node_type === 'send_list');

  return (
    <Sheet open onOpenChange={(v) => !v && onClose()}>
      <SheetContent side="right" className="bg-popover flex w-full flex-col gap-0 p-0 sm:max-w-sm">
        <SheetHeader className="border-border flex-row items-center gap-3 space-y-0 border-b px-4 py-3">
          <div className="min-w-0 flex-1">
            <SheetTitle className="text-[15px]">{t('title')}</SheetTitle>
            <SheetDescription className="text-muted-foreground text-xs">{t('help')}</SheetDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={reset} aria-label={t('restart')}>
            <RotateCcw className="h-4 w-4" />
            {t('restart')}
          </Button>
        </SheetHeader>

        <div className="flex-1 space-y-2 overflow-y-auto bg-[#0b141a] px-3 py-4" aria-live="polite">
          {lines.map((line, i) => {
            if (line.who === 'note') {
              return (
                <div key={i} className="flex justify-center">
                  <span className="rounded-md bg-white/10 px-2.5 py-1 text-center text-[11.5px] text-white/70">
                    {t(`notes.${line.note}`, { detail: 'detail' in line && line.detail ? line.detail : '' })}
                  </span>
                </div>
              );
            }
            if (line.who === 'user') {
              return (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[80%] rounded-lg rounded-tr-none bg-[#005c4b] px-3 py-1.5 text-[13px] whitespace-pre-wrap text-white">
                    {line.text}
                  </div>
                </div>
              );
            }
            const tappable = canTap && i === lastBot;
            return (
              <div key={i} className="flex max-w-[85%] flex-col gap-1">
                <div className="rounded-lg rounded-tl-none bg-[#202c33] px-3 py-1.5 text-[13px] whitespace-pre-wrap text-white">
                  {line.kind === 'media' ? (
                    <>
                      <span className="flex items-center gap-1.5 text-white/80">
                        <FileText className="h-4 w-4" />
                        {line.filename || t(`media.${line.media_type || 'document'}`)}
                      </span>
                      {line.caption && <div className="mt-1">{line.caption}</div>}
                    </>
                  ) : (
                    line.text || <span className="text-white/50 italic">{t('emptyMessage')}</span>
                  )}
                  {line.kind === 'list' && (
                    <div className="mt-2 flex items-center justify-center gap-1.5 border-t border-white/10 pt-1.5 text-[#53bdeb]">
                      <List className="h-3.5 w-3.5" />
                      {line.button_label || t('listButton')}
                    </div>
                  )}
                </div>
                {(line.kind === 'buttons' || line.kind === 'list') &&
                  line.options.map((opt, j) => (
                    <button
                      key={j}
                      type="button"
                      disabled={!tappable}
                      onClick={() => tap(j)}
                      className={cn(
                        'rounded-lg bg-[#202c33] px-3 py-1.5 text-center text-[13px] text-[#53bdeb]',
                        tappable ? 'hover:bg-[#2a3942]' : 'opacity-50',
                      )}
                    >
                      {opt || t('untitledOption')}
                    </button>
                  ))}
              </div>
            );
          })}
          <div ref={endRef} />
        </div>

        <form
          className="border-border flex items-center gap-2 border-t px-3 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(draft);
          }}
        >
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={canTap ? t('tapOrType') : t('typeMessage')}
            className="bg-muted"
          />
          <Button type="submit" size="icon" aria-label={t('send')} disabled={!draft.trim()}>
            <SendHorizontal className="h-4 w-4" />
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
