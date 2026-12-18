import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { setupI18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { I18nProvider } from '@lingui/react';
import { messages } from '@/locales/pt-BR.js';
import { WorkflowNavigationRail } from '../WorkflowNavigationRail';

test('the workflow toolbar and slicing hint use the compiled Portuguese catalog', async () => {
  const i18n = setupI18n({ locale: 'pt-BR', messages: { 'pt-BR': messages } });
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <WorkflowNavigationRail
            steps={[{ mode: 'prepare', label: i18n._(msg`Prepare`), step: 1, icon: null, hint: '', locked: false }]}
            activeMode="prepare"
            isDisabled
            onModeChange={() => {}}
          />
        </I18nProvider>,
      );
    });
    const toolbar = document.body.querySelector('[role="toolbar"]');
    assert.ok(toolbar);
    assert.equal(toolbar.getAttribute('aria-label'), 'Fluxo de impressão');
    const button = toolbar.querySelector('button');
    assert.ok(button?.disabled);
    assert.match(button.title, /Fatiamento em andamento/);
  } finally {
    await act(async () => root.unmount());
  }
});
