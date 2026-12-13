// M2 renderer — the configurable copy/model adapter port.
//
// Acceptance line (milestone M2, first bullet): the renderer runs with a
// configurable copy/model adapter, Ollama on the VPS private network by
// default. Proved here without a live model:
//
// - the deployment default resolves to the private-network Ollama adapter;
// - the adapter's HTTP request/response contract is exercised against a
//   recording fetch stub (prompt carries only the declared copy slots, facts
//   travel as data, cost is the local-inference zero);
// - an injected adapter (the acceptance suite's stub shape) is used verbatim,
//   labelled in provenance, and its per-call cost is recorded in micro-USD;
// - operator copy never calls the adapter at all;
// - transport failure, per-render budget and the per-lead attempt/spend caps
//   all refuse before anything is stored, and the cap/budget refusals never
//   invoke the paid adapter.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { TOKENS, WORKSPACE } from '../helpers.mjs';
import {
  ROUTES,
  buildBrief,
  createStubCopyAdapter,
  sha256Hex,
} from '../../../../tests/helpers/m2-fixture.mjs';
import { validateExport } from '../../../../src/export/portable-rules.mjs';
import {
  createOllamaCopyAdapter,
  resolveCopyAdapter,
  PROMPT_VERSION,
} from '../../src/implement-renderer/adapter.mjs';
import {
  DEFAULT_OLLAMA_BASE_URL,
  DEFAULT_OLLAMA_MODEL,
  loadRendererEnv,
} from '../../src/implement-renderer/adapter-config.mjs';
import { storedVersions, withRendererApi } from './support.mjs';

const noCopy = (templateId = 'landscaping') => buildBrief(templateId, { copy: null });

test('M2 adapter: Ollama is the deployment default on the private network', () => {
  const settings = loadRendererEnv({});
  assert.equal(settings.copyAdapterMode, 'ollama');
  assert.equal(settings.ollama.baseUrl, 'http://ollama:11434');
  assert.equal(settings.ollama.model, 'llama3.1:8b');

  const pack = { slots: { copy: ['headline', 'about'] } };
  const adapter = resolveCopyAdapter({ config: {}, env: settings, pack });
  assert.equal(adapter.id, 'ollama');
  assert.equal(adapter.model, 'llama3.1-8b', 'the provenance label is copy_source-safe; the wire tag travels separately');
  assert.equal(adapter.baseUrl, DEFAULT_OLLAMA_BASE_URL);
  assert.equal(typeof adapter.proposeCopy, 'function');
});

test('M2 adapter: template-default mode and an explicit none resolve to no model call', () => {
  const pack = { slots: { copy: ['headline', 'about'] } };
  assert.equal(resolveCopyAdapter({ config: { renderer: { copyAdapterMode: 'template-default' } }, env: loadRendererEnv({}), pack }), null);
  assert.equal(resolveCopyAdapter({ config: { copyAdapter: null }, env: loadRendererEnv({}), pack }), null);

  const stub = createStubCopyAdapter();
  assert.equal(resolveCopyAdapter({ config: { copyAdapter: stub }, env: loadRendererEnv({}), pack }), stub);
});

test('M2 adapter: Ollama request/response contract, via a recording fetch stub', async () => {
  const requests = [];
  const facts = { business_name: 'Fixture Lawn', city: 'Hastings', state: 'Michigan' };
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        message: { content: JSON.stringify({ headline: 'Local care in Hastings', about: 'Fictional fixture copy.' }) },
        prompt_eval_count: 40,
        eval_count: 5,
      }),
    };
  };
  const adapter = createOllamaCopyAdapter({
    slots: ['headline', 'about'],
    baseUrl: 'http://ollama:11434',
    model: 'fixture-model',
    fetchImpl,
  });

  const proposal = await adapter.proposeCopy(facts);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'http://ollama:11434/api/chat');
  assert.equal(requests[0].body.model, 'fixture-model');
  assert.equal(requests[0].body.stream, false);
  assert.equal(requests[0].body.format, 'json');
  assert.equal(requests[0].body.options.temperature, 0, 'the renderer is deterministic by default');
  assert.match(requests[0].body.messages[0].content, /headline, about/, 'the model is asked for the declared slots only');
  assert.deepEqual(JSON.parse(requests[0].body.messages[1].content), facts, 'facts travel as data, never as prompt prose');
  assert.deepEqual(proposal.values, { headline: 'Local care in Hastings', about: 'Fictional fixture copy.' });
  assert.equal(proposal.cost_usd, 0, 'VPS-local inference costs no metered provider spend');
  assert.equal(proposal.prompt_version, PROMPT_VERSION);
  assert.equal(proposal.tokens, 45);
});

test('M2 adapter: an Ollama transport or shape failure is adapter_unavailable, never partial copy', async () => {
  const cases = [
    async () => ({ ok: false, status: 503, json: async () => ({}) }),
    async () => ({ ok: true, status: 200, json: async () => ({ message: { content: 'not json' } }) }),
    async () => ({ ok: true, status: 200, json: async () => ({ message: {} }) }),
    async () => { throw new Error('connection refused'); },
  ];
  for (const fetchImpl of cases) {
    const adapter = createOllamaCopyAdapter({ slots: ['headline', 'about'], fetchImpl });
    await assert.rejects(() => adapter.proposeCopy({ city: 'Hastings' }), (error) => error.code === 'adapter_unavailable');
  }
});

test('M2 adapter: an injected adapter produces labelled copy, is called once, and its cost is recorded', () => {
  const stub = createStubCopyAdapter({ costUsd: 0.0025 });
  return withRendererApi(async ({ call }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: noCopy() });

    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(stub.calls, 1, 'exactly one propose_copy per render');
    assert.equal(response.body.copy_source, 'model:stub/fixture-1');
    assert.equal(response.body.generation.adapter_id, 'stub');
    assert.equal(response.body.generation.model, 'fixture-1');
    assert.equal(response.body.generation.cost_micro_usd, 2500);
    assert.equal(response.body.generation.copy_source, 'model:stub/fixture-1', 'the generation record carries the copy provenance');
    assert.equal(response.body.generation.renderer_version, '0.1.0');
    assert.equal(response.body.qa.result, 'fail', 'no QA worker configured fails closed');
    const bytes = response.body.files.map((file) => ({ path: file.path, bytes: Buffer.from(file.text, 'utf8') }));
    assert.equal(validateExport(bytes).ok, true);
  }, { config: { copyAdapter: stub, qaWorker: null } });
});

test('M2 adapter: operator copy in the brief never calls the adapter', () => {
  const stub = createStubCopyAdapter();
  return withRendererApi(async ({ call }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: buildBrief('landscaping') });
    assert.equal(response.status, 200);
    assert.equal(stub.calls, 0, 'operator copy resolves inside the renderer, not through the model port');
    assert.equal(response.body.copy_source, 'operator');
    assert.equal(response.body.generation.cost_micro_usd, 0);
  }, { config: { copyAdapter: stub } });
});

test('M2 adapter: a proposal over the per-render budget refuses with no version stored', () => {
  const stub = createStubCopyAdapter({ costUsd: 25 });
  return withRendererApi(async ({ call, artifactsDir }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: noCopy() });
    assert.equal(response.status, 409);
    assert.equal(response.body.error, 'budget_exceeded');
    assert.equal(response.body.artifact_id, undefined);
    assert.equal(stub.calls, 1, 'the proposal was made and then refused, never degraded to defaults');
    assert.deepEqual(storedVersions(artifactsDir, WORKSPACE), []);
  }, { config: { copyAdapter: stub, renderer: { maxAdapterCostUsd: 5 } } });
});

test('M2 adapter: a model transport failure refuses the render and stores nothing', () => {
  const failing = {
    id: 'ollama',
    model: 'fixture-model',
    proposeCopy() {
      throw Object.assign(new Error('connection refused'), { code: 'adapter_unavailable' });
    },
  };
  return withRendererApi(async ({ call, artifactsDir }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: noCopy() });
    assert.equal(response.status, 502);
    assert.equal(response.body.error, 'adapter_unavailable');
    assert.deepEqual(storedVersions(artifactsDir, WORKSPACE), []);
  }, { config: { copyAdapter: failing } });
});

test('M2 adapter: the five-attempt cap refuses the sixth attempt before the adapter is called', () => {
  const stub = createStubCopyAdapter();
  return withRendererApi(async ({ call, artifactsDir }) => {
    const brief = noCopy();
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
      assert.equal(response.status, 200, `attempt ${attempt}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.lineage_ordinal, attempt);
    }
    assert.equal(stub.calls, 5);

    const refused = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, 'cap_exhausted');
    assert.equal(stub.calls, 5, 'the paid adapter is never called for a refused attempt');
    assert.equal(storedVersions(artifactsDir, WORKSPACE).length, 5);
  }, { config: { copyAdapter: stub } });
});

test('M2 adapter: the $5.00 lead budget refuses the attempt that would exceed it, before the adapter runs', () => {
  const stub = createStubCopyAdapter({ costUsd: 2.5 });
  return withRendererApi(async ({ call, artifactsDir }) => {
    const brief = noCopy();
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      assert.equal(response.body.generation.cost_micro_usd, 2_500_000);
    }
    assert.equal(stub.calls, 2);

    const refused = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: brief });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error, 'budget_exhausted');
    assert.equal(stub.calls, 2, 'no model call once the lead budget is spent');
    assert.equal(storedVersions(artifactsDir, WORKSPACE).length, 2);
  }, { config: { copyAdapter: stub } });
});

test('M2 adapter: an unreachable deployment-default Ollama falls back to deterministic pack copy, truthfully labelled', () => {
  return withRendererApi(async ({ call }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: noCopy() });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.copy_source, 'template-default', 'the record never claims model copy the model did not write');
    assert.equal(response.body.generation.adapter_id, 'none');
    assert.equal(response.body.generation.cost_micro_usd, 0);
    assert.equal(response.body.qa.result, 'fail', 'no QA worker configured fails closed');
  }, {
    config: {
      qaWorker: null, // opt out of the shipped QA job: this test is about copy only
      renderer: {
        copyAdapterMode: 'ollama',
        // Loopback port 9 is closed: the connection is refused immediately and
        // no external origin is ever contacted.
        ollama: { baseUrl: 'http://127.0.0.1:9', model: 'fixture-model', timeoutMs: 2000 },
      },
    },
  });
});

test('M2 adapter: no prompt or adapter marker enters the delivered page', () => {
  const stub = createStubCopyAdapter();
  return withRendererApi(async ({ call }) => {
    const response = await call('POST', ROUTES.generation, { token: TOKENS.admin, body: noCopy() });
    assert.equal(response.status, 200);
    const file = response.body.files.find((entry) => entry.path === 'index.html');
    assert.ok(!file.text.includes(PROMPT_VERSION), 'no prompt or adapter marker enters the delivered page');
    assert.ok(!file.text.includes('proposeCopy'), 'no adapter internals enter the delivered page');
    assert.equal(sha256Hex(Buffer.from(file.text, 'utf8')), file.sha256);
  }, { config: { copyAdapter: stub } });
});
