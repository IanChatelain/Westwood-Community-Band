'use client';

import React from 'react';
import { SidebarBlock, SidebarBlockType, SidebarFeeItem } from '@/types';
import { Plus, Trash2, X, GripVertical, PanelRight } from 'lucide-react';
import { Button, IconButton, DragHandle, SortableList, ConfirmDialog, EmptyState, inputClass, cx } from '@/components/cms/ui';

interface GlobalSidebarEditorProps {
  blocks: SidebarBlock[];
  onChange: (blocks: SidebarBlock[]) => void;
}

const SIDEBAR_BLOCK_TYPES: { value: SidebarBlockType; label: string }[] = [
  { value: 'rehearsals', label: 'Rehearsals' },
  { value: 'fees', label: 'Fees' },
  { value: 'contact', label: 'Contact' },
  { value: 'custom', label: 'Custom' },
];

const DEFAULT_SIDEBAR_FEE_ITEMS: SidebarFeeItem[] = [
  { label: 'Annual Fee', amount: '$100.00' },
  { label: 'Students', amount: '$50.00' },
  { label: 'Polo Shirt', amount: '$25.00' },
];

export default function GlobalSidebarEditor({ blocks, onChange }: GlobalSidebarEditorProps) {
  const addBlock = (type: SidebarBlockType) => {
    const id = Math.random().toString(36).substring(2, 11);
    const newBlock: SidebarBlock = {
      id,
      type,
      order: blocks.length,
      title: type === 'custom' ? 'Custom' : undefined,
      content: '',
    };
    onChange([...blocks, newBlock]);
  };

  const removeBlock = (id: string) => {
    onChange(blocks.filter((b) => b.id !== id).map((b, i) => ({ ...b, order: i })));
  };

  const updateBlock = (id: string, updates: Partial<SidebarBlock>) => {
    onChange(blocks.map((b) => (b.id === id ? { ...b, ...updates } : b)));
  };

  const [pendingRemoveId, setPendingRemoveId] = React.useState<string | null>(null);
  const pendingBlock = blocks.find((b) => b.id === pendingRemoveId);
  const sorted = [...blocks].sort((a, b) => a.order - b.order);
  const typeLabel = (b: SidebarBlock) =>
    (b.type === 'custom' && b.title?.trim()) || SIDEBAR_BLOCK_TYPES.find((t) => t.value === b.type)?.label || b.type;

  return (
    <div className="space-y-5">
      {pendingBlock && (
        <ConfirmDialog
          title={`Remove the ${typeLabel(pendingBlock)} block?`}
          description="It will disappear from the sidebar on every page once you save the sidebar."
          confirmLabel="Remove block"
          onConfirm={() => { removeBlock(pendingBlock.id); setPendingRemoveId(null); }}
          onCancel={() => setPendingRemoveId(null)}
        />
      )}
      {sorted.length === 0 ? (
        <EmptyState icon={PanelRight}>The sidebar is empty. Add a block below.</EmptyState>
      ) : (
        <SortableList
          items={sorted}
          getId={(b) => b.id}
          onReorder={(next) => onChange(next.map((b, i) => ({ ...b, order: i })))}
          noun="block"
          ariaLabel="Sidebar blocks"
          getItemLabel={(b) => `${typeLabel(b)} block`}
          className="space-y-3"
          renderOverlay={(b) => (
            <div className="flex items-center gap-2 px-2 py-2 bg-white border border-slate-300 rounded-lg">
              <span className="text-slate-500"><GripVertical size={16} /></span>
              <span className="text-sm font-semibold text-slate-700">{typeLabel(b)}</span>
            </div>
          )}
          renderItem={(block, { handleProps, isDragging }) => {
          const isRehearsals = block.type === 'rehearsals';
          const isFees = block.type === 'fees';
          const isContact = block.type === 'contact';
          const isCustom = block.type === 'custom';

          const effectiveFeeItems =
            isFees && block.feeItems && block.feeItems.length > 0
              ? block.feeItems
              : isFees
                ? DEFAULT_SIDEBAR_FEE_ITEMS
                : [];

          return (
            <div className="p-3 bg-slate-50/70 rounded-lg border border-slate-200 space-y-3">
              <div className="flex items-center gap-1.5 -ml-1">
                <DragHandle {...handleProps} label={`Reorder ${typeLabel(block)} block`} isDragging={isDragging} />
                <span className="flex-1 text-sm font-semibold text-slate-700">{typeLabel(block)}</span>
                <IconButton label={`Remove ${typeLabel(block)} block`} icon={Trash2} tone="danger" onClick={() => setPendingRemoveId(block.id)} />
              </div>

              {isRehearsals && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className={cx(inputClass, 'col-span-2')}
                    value={block.title ?? 'Rehearsals'}
                    onChange={(e) => updateBlock(block.id, { title: e.target.value })}
                    placeholder="Title (e.g. Rehearsals)"
                  />
                  <input
                    className={inputClass}
                    value={block.day ?? 'Thursday Evenings'}
                    onChange={(e) => updateBlock(block.id, { day: e.target.value })}
                    placeholder="Day (e.g. Thursday Evenings)"
                  />
                  <input
                    className={inputClass}
                    value={block.time ?? '7:15 to 9:15 p.m.'}
                    onChange={(e) => updateBlock(block.id, { time: e.target.value })}
                    placeholder="Time (e.g. 7:15 to 9:15 p.m.)"
                  />
                  <input
                    className={cx(inputClass, 'col-span-2')}
                    value={block.venueName ?? 'The Band Room'}
                    onChange={(e) => updateBlock(block.id, { venueName: e.target.value })}
                    placeholder="Venue (e.g. The Band Room)"
                  />
                  <input
                    className={cx(inputClass, 'col-span-2')}
                    value={block.addressLine1 ?? 'John Taylor Collegiate'}
                    onChange={(e) => updateBlock(block.id, { addressLine1: e.target.value })}
                    placeholder="Address line 1 (e.g. John Taylor Collegiate)"
                  />
                  <input
                    className={cx(inputClass, 'col-span-2')}
                    value={block.addressLine2 ?? '470 Hamilton Avenue, Winnipeg, Manitoba'}
                    onChange={(e) => updateBlock(block.id, { addressLine2: e.target.value })}
                    placeholder="Address line 2 (e.g. 470 Hamilton Ave, Winnipeg)"
                  />
                  <input
                    className={cx(inputClass, 'col-span-2')}
                    value={
                      block.mapUrl ?? 'https://maps.google.ca/maps?q=470+Hamilton+Avenue,+Winnipeg,+MB'
                    }
                    onChange={(e) => updateBlock(block.id, { mapUrl: e.target.value })}
                    placeholder="Map / directions URL"
                  />
                </div>
              )}

              {isFees && (
                <div className="space-y-3">
                  <input
                    className={inputClass}
                    value={block.title ?? 'Membership Fees'}
                    onChange={(e) => updateBlock(block.id, { title: e.target.value })}
                    placeholder="Title (e.g. Membership Fees)"
                  />
                  <input
                    className={inputClass}
                    value={block.seasonLabel ?? 'Band Season: September to June'}
                    onChange={(e) => updateBlock(block.id, { seasonLabel: e.target.value })}
                    placeholder="Season note (e.g. Band Season: September to June)"
                  />
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-slate-600">Fee items</span>
                    {effectiveFeeItems.map((item, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input
                          className={cx(inputClass, 'flex-1 min-w-0')}
                          value={item.label}
                          onChange={(e) => {
                            const items = [...effectiveFeeItems];
                            items[idx] = { ...items[idx], label: e.target.value };
                            updateBlock(block.id, { feeItems: items });
                          }}
                          placeholder="Label"
                        />
                        <input
                          className={inputClass.replace('w-full', 'w-24 shrink-0')}
                          value={item.amount}
                          onChange={(e) => {
                            const items = [...effectiveFeeItems];
                            items[idx] = { ...items[idx], amount: e.target.value };
                            updateBlock(block.id, { feeItems: items });
                          }}
                          placeholder="Amount"
                        />
                        <IconButton
                          label="Remove fee"
                          icon={X}
                          tone="danger"
                          className="self-center"
                          onClick={() => {
                            const items = effectiveFeeItems.filter((_, i) => i !== idx);
                            updateBlock(block.id, { feeItems: items });
                          }}
                        />
                      </div>
                    ))}
                    <Button
                      size="xs"
                      icon={Plus}
                      onClick={() => {
                        const items: SidebarFeeItem[] = [...effectiveFeeItems, { label: '', amount: '' }];
                        updateBlock(block.id, { feeItems: items });
                      }}
                    >
                      Add fee
                    </Button>
                  </div>
                </div>
              )}

              {isContact && (
                <div className="space-y-3">
                  <input
                    className={inputClass}
                    value={block.title ?? 'Contact'}
                    onChange={(e) => updateBlock(block.id, { title: e.target.value })}
                    placeholder="Title (e.g. Contact)"
                  />
                  <textarea
                    className={cx(inputClass, 'resize-y')}
                    rows={2}
                    value={block.body ?? ''}
                    onChange={(e) => updateBlock(block.id, { body: e.target.value })}
                    placeholder="Body text above the button"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      className={inputClass}
                      value={block.linkLabel ?? 'Get in Touch'}
                      onChange={(e) => updateBlock(block.id, { linkLabel: e.target.value })}
                      placeholder="Button label (e.g. Get in Touch)"
                    />
                    <input
                      className={inputClass}
                      value={block.href ?? '/contact'}
                      onChange={(e) => updateBlock(block.id, { href: e.target.value })}
                      placeholder="Button link (e.g. /contact)"
                    />
                  </div>
                </div>
              )}

              {isCustom && (
                <div className="space-y-3">
                  <input
                    className={inputClass}
                    value={block.title ?? ''}
                    onChange={(e) => updateBlock(block.id, { title: e.target.value })}
                    placeholder="Title"
                  />
                  <textarea
                    className={cx(inputClass, 'resize-y')}
                    rows={3}
                    value={block.content ?? ''}
                    onChange={(e) => updateBlock(block.id, { content: e.target.value })}
                    placeholder="Content"
                  />
                </div>
              )}
            </div>
          );
          }}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wide mr-1">Add block</span>
        {SIDEBAR_BLOCK_TYPES.map(({ value, label }) => (
          <Button key={value} size="sm" icon={Plus} onClick={() => addBlock(value)}>
            {label}
          </Button>
        ))}
      </div>
    </div>
  );
}
