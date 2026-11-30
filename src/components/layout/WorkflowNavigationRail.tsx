"use client";

import React from 'react';
import { createPortal } from 'react-dom';
import { useLingui } from '@lingui/react';
import { msg } from '@lingui/core/macro';
import { Lock } from 'lucide-react';
import type { SupportMode } from '@/supports/types';

const WORKFLOW_RAIL_LEFT_PX = 8;
const WORKFLOW_RAIL_WIDTH_PX = 84;
export const WORKFLOW_RAIL_RESERVED_WIDTH_PX = WORKFLOW_RAIL_WIDTH_PX + WORKFLOW_RAIL_LEFT_PX * 2;

export type WorkflowNavigationStep = {
  mode: SupportMode;
  label: string;
  step: number;
  icon: React.ReactNode;
  hint: string;
  locked: boolean;
};

type WorkflowNavigationRailProps = {
  steps: WorkflowNavigationStep[];
  activeMode: SupportMode;
  isDisabled?: boolean;
  onModeChange: (mode: SupportMode) => void;
};

export function WorkflowNavigationRail({
  steps,
  activeMode,
  isDisabled = false,
  onModeChange,
}: WorkflowNavigationRailProps) {
  const { _ } = useLingui();
  const [isMounted, setIsMounted] = React.useState(false);

  React.useEffect(() => setIsMounted(true), []);
  if (!isMounted) return null;

  return createPortal(
    <div
      aria-label={_(msg`Print workflow`)}
      className="fixed bottom-2 top-[var(--topbar-height)] z-[45] flex flex-col items-center overflow-y-auto overflow-x-hidden rounded-xl border p-1.5 shadow-lg backdrop-blur-md custom-scrollbar"
      style={{
        left: WORKFLOW_RAIL_LEFT_PX,
        width: WORKFLOW_RAIL_WIDTH_PX,
        borderColor: 'color-mix(in srgb, var(--border-subtle), transparent 8%)',
        background: 'color-mix(in srgb, var(--surface-0), transparent 8%)',
      }}
      data-no-drag="true"
      data-no-window-drag="true"
      role="toolbar"
      aria-orientation="vertical"
    >
      <div className="flex w-full shrink-0 flex-col gap-1">
        {steps.map((item) => {
          const active = activeMode === item.mode;
          const disabled = item.locked || isDisabled;

          return (
            <button
              key={item.mode}
              type="button"
              onClick={() => { if (!disabled) onModeChange(item.mode); }}
              disabled={disabled}
              aria-disabled={disabled}
              aria-current={active ? 'step' : undefined}
              aria-label={`${item.step}. ${item.label}. ${item.hint}`}
              title={isDisabled
                ? _(msg`Slicing in progress. Workflow navigation is temporarily disabled.`)
                : disabled
                  ? item.mode === 'printing'
                    ? _(msg`Run slicing in Export to unlock Printing preview`)
                    : _(msg`Load a model in Prepare to unlock Support and Export`)
                  : item.hint}
              className="editor-rail-button workflow-step"
            >
              <span
                className="workflow-step-icon"
                aria-hidden="true"
              >
                {item.icon}
              </span>
              <span className="max-w-full [overflow-wrap:anywhere]">
                {item.label}
              </span>
              {item.locked && <Lock className="absolute right-1 top-1 size-3" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
