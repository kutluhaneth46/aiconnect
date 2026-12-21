// The signal that follows the caller's stop and the SDK's own, read in a browser that has `AbortSignal.any` and in
// one that lacks it, as Safari before 17.4 does, and a web account's answer without that method.

import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { eitherSignal } from './eitherSignal.ts';
import { createChatGuard } from './guards/chatGuard.ts';
import { runConversation } from './toolLoop.ts';
import { webSession } from './webAccounts/openAiCompatibleSession.ts';

function withoutAny(t: TestContext): void {
  const native = Object.getOwnPropertyDescriptor(AbortSignal, 'any')!;
  Reflect.deleteProperty(AbortSignal, 'any');
  t.after(() => Object.defineProperty(AbortSignal, 'any', native));
}

for (const browser of ['with AbortSignal.any', 'without AbortSignal.any']) {
  test(`${browser}, the first of the two to abort gives its reason, once`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    for (const first of ['callers', 'own'] as const) {
      const stops = { callers: new AbortController(), own: new AbortController() };
      const { signal } = eitherSignal(stops.callers.signal, stops.own.signal);
      let aborts = 0;
      signal.addEventListener('abort', () => {
        aborts += 1;
      });
      assert.equal(signal.aborted, false);
      stops[first].abort(`${first} stopped`);
      assert.equal(signal.reason, `${first} stopped`);
      // The signal that did not abort keeps no listener.
      assert.equal(getEventListeners(stops[first === 'own' ? 'callers' : 'own'].signal, 'abort').length, 0);
      stops.callers.abort('too late');
      stops.own.abort('too late');
      assert.equal(signal.reason, `${first} stopped`);
      assert.equal(aborts, 1);
    }
  });

  test(`${browser}, a signal aborted before counts at once, and no caller's signal leaves the SDK's own`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    const open = new AbortController().signal;
    assert.equal(eitherSignal(AbortSignal.abort('callers'), open).signal.reason, 'callers');
    assert.equal(eitherSignal(open, AbortSignal.abort('own')).signal.reason, 'own');
    assert.equal(eitherSignal(AbortSignal.abort('callers'), AbortSignal.abort('own')).signal.reason, 'callers');
    assert.equal(eitherSignal(undefined, open).signal, open);
  });

  test(`${browser}, release drops the fallback listeners while neither signal aborted`, (t) => {
    if (browser.startsWith('without')) {
      withoutAny(t);
    }
    const callers = new AbortController();
    const own = new AbortController();
    const { signal, release } = eitherSignal(callers.signal, own.signal);
    release();
    assert.equal(getEventListeners(callers.signal, 'abort').length, 0);
    assert.equal(getEventListeners(own.signal, 'abort').length, 0);
    // With AbortSignal.any, release is a no-op and the join still follows both. Without it, release
    // removed the listeners, so aborting either side leaves the joined signal open.
    if (browser.startsWith('without')) {
      assert.equal(signal.aborted, false);
      callers.abort('after release');
      own.abort('after release');
      assert.equal(signal.aborted, false);
    }
  });
}

test('a web account answers a guarded question without AbortSignal.any', async (t) => {
  withoutAny(t);
  const answer = 'data: {"choices":[{"delta":{"content":"Try Piranesi."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
  const session = webSession({
    providerId: 'openrouter',
    providerName: 'OpenRouter',
    model: 'openrouter/auto',
    endpoint: 'https://openrouter.test/v1/chat/completions',
    credential: async () => ({ account: 'openrouter', key: 'key-1' }),
    renew: async () => null,
    onRefused: () => undefined,
    fetch: async () => new Response(answer, { headers: { 'content-type': 'text/event-stream' } }),
  });
  const { signal } = new AbortController();
  const messages = [{ role: 'user' as const, content: 'A calm book' }];
  assert.deepEqual(await runConversation({ session, messages, signal, guard: createChatGuard() }), [
    { role: 'assistant', content: 'Try Piranesi.' },
  ]);
});

test('without AbortSignal.any, a page signal keeps no listener once each guarded question ended', async (t) => {
  withoutAny(t);
  const session = {
    providerId: 'played',
    model: 'played',
    chat: async () => ({
      message: { role: 'assistant' as const, content: 'Try Piranesi.' },
      finishReason: 'stop' as const,
      model: 'played',
    }),
  };
  const page = new AbortController();
  for (let question = 0; question < 100; question += 1) {
    const messages = [{ role: 'user' as const, content: 'A calm book' }];
    await runConversation({ session, messages, signal: page.signal, guard: createChatGuard() });
  }
  assert.equal(getEventListeners(page.signal, 'abort').length, 0);
});
