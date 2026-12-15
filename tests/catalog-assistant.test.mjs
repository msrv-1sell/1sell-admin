import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogAssistantDraftReason, parseAssistantChanges, parseAssistantDraftRequest, projectAssistantDraft, projectAssistantState,
} from '../src/app/catalog-assistant-data.ts';

const requestId = '95cd86e1-4f37-450e-ba20-bf236ae8ed69';
const draftId = '64db6960-a1b0-4b89-b0e6-97bdaad5f05d';
const version = 'a'.repeat(64);
const photo = 'b'.repeat(64);
const command = { external_id: 'Горшок / 1', expected_version: version, request_id: requestId,
  action: 'content', instruction: '', fields: ['description'] };

test('catalog assistant maps validation locations to fixed guidance and ignores raw diagnostics', () => {
  const issue = { loc: ['body', 'instruction'], type: 'string_too_long' };
  assert.equal(catalogAssistantDraftReason(422, { error: { code: 'validation_error', details: { errors: [issue] } } }),
    'shorten_instruction');
  assert.equal(catalogAssistantDraftReason(422, { detail: [{ ...issue, input: 'synthetic input', ctx: { error: 'synthetic context' } }] }),
    'shorten_instruction');
  assert.equal(catalogAssistantDraftReason(422, { error: { code: 'catalog_ai_invalid_input', details: { errors: [
    { ...issue, loc: ['body', 'photo_id'], message: 'synthetic details' },
  ] } } }), undefined);
  assert.equal(catalogAssistantDraftReason(422, { error: { code: 'catalog_ai_invalid_input' } }), 'shorten_instruction');
  assert.equal(catalogAssistantDraftReason(422, { error: { code: 'catalog_ai_privacy_blocked' } }), 'photo_blocked');
  assert.equal(catalogAssistantDraftReason(409, { error: { code: 'catalog_ai_request_pending' } }), 'pending');
  assert.equal(catalogAssistantDraftReason(502, { error: { code: 'catalog_ai_privacy_blocked' } }), undefined);
});

test('catalog assistant recognises only the fixed disabled action error on 403', () => {
  const code = 'catalog_ai_disabled';
  assert.equal(catalogAssistantDraftReason(403, { error: { code, message: 'synthetic diagnostic' } }), 'action_disabled');
  assert.equal(catalogAssistantDraftReason(403, { detail: { code } }), 'action_disabled');
  assert.equal(catalogAssistantDraftReason(403, { error: { code: 'catalog_ai_forbidden' } }), undefined);
  assert.equal(catalogAssistantDraftReason(422, { error: { code } }), undefined);
});

test('catalog assistant leaves generation out when the capabilities omit it', () => {
  const reservations = { content: '3000', analyze: '7000', edit: '9000' };
  assert.deepEqual(projectAssistantState({
    version, enabled: true, actions: ['content', 'analyze', 'edit'], reservations: { ...reservations, generate: '11000' },
    photo_ids: [photo],
  }), { version, enabled: true, actions: ['content', 'analyze', 'edit'], reservations, photo_ids: [photo] });
});

test('catalog assistant only accepts exact actions, IDs and selected fields', () => {
  assert.deepEqual(parseAssistantDraftRequest(command), command);
  const analysis = { ...command, action: 'analyze', photo_id: photo, fields: ['alt'] };
  assert.deepEqual(parseAssistantDraftRequest(analysis), analysis);
  const image = { ...command, action: 'generate', instruction: 'Иллюстрация к описанию', fields: [] };
  assert.deepEqual(parseAssistantDraftRequest(image), image);
  assert.deepEqual(parseAssistantDraftRequest({ ...image, action: 'edit', photo_id: photo }),
    { ...image, action: 'edit', photo_id: photo });
  for (const invalid of [{ ...analysis, photo_id: 'https://other.invalid/img' }, { ...analysis, url: 'https://other.invalid/img' },
    { ...analysis, photo_id: undefined }, { ...command, fields: ['alt'] }, { ...command, fields: ['description', 'description'] },
    { ...image, fields: ['alt'] }, { ...image, instruction: '   ' }, { ...image, photo_id: photo },
    { ...image, expected_version: 'missing' }, { ...command, instruction: 'а'.repeat(501) }, { ...command, action: 'other' }]) {
    assert.equal(parseAssistantDraftRequest(invalid), undefined);
  }
});

test('catalog assistant apply body excludes noncatalog fields and image bytes', () => {
  const selected = { expected_version: version, specifications: [{ name: ' Материал ', value: ' Керамика ' }] };
  assert.deepEqual(parseAssistantChanges(selected), { ...selected, specifications: [{ name: 'Материал', value: 'Керамика' }] });
  assert.deepEqual(parseAssistantChanges({ expected_version: version, add_image: true, alt: 'Иллюстрация' }),
    { expected_version: version, add_image: true, alt: 'Иллюстрация' });
  for (const invalid of [{ expected_version: version }, { ...selected, image_base64: 'data' }, { ...selected, price: '1' },
    { ...selected, specifications: [...selected.specifications, ...selected.specifications] },
    { ...selected, specifications: Array.from({ length: 21 }, (_, i) => ({ name: 'Свойство ' + i, value: 'Значение' })) },
    { ...selected, alt: 'а'.repeat(301) }, { ...selected, description: 'а'.repeat(2001) }]) {
    assert.equal(parseAssistantChanges(invalid), undefined);
  }
});

test('catalog assistant projects only the requested content and private, bounded WebP results', () => {
  const input = {
    draft_id: draftId, external_id: command.external_id, version, action: 'content', description: 'Черновик',
    specifications: [{ name: 'Материал', value: 'Керамика' }], photo_id: null, alt: 'Чужое поле',
    image_base64: null, tokens: '123', hidden: 'untrusted',
  };
  assert.deepEqual(projectAssistantDraft(input, command), {
    draft_id: draftId, external_id: command.external_id, version, action: 'content', description: 'Черновик',
    specifications: [], photo_id: null, alt: null, image_base64: null, tokens: '123',
  });
  assert.equal(projectAssistantDraft({ ...input, external_id: 'other' }, command), undefined);
  const image = { ...command, action: 'generate', instruction: 'Новый кадр', fields: [] };
  const base64 = Buffer.from('RIFF\x04\x00\x00\x00WEBP').toString('base64');
  const media = { ...input, action: 'generate', description: null, specifications: [], alt: null, image_base64: base64 };
  assert.equal(projectAssistantDraft(media, image)?.image_base64, base64);
  for (const invalid of ['data:image/webp;base64,' + base64, 'cG5nCg==', base64.repeat(78000)]) {
    assert.equal(projectAssistantDraft({ ...media, image_base64: invalid }, image), undefined);
  }
  assert.deepEqual(projectAssistantState({
    version, enabled: true, actions: ['generate', 'unknown', 'edit', 'content'], reservations: { generate: '11000', edit: '9000' },
    photo_ids: [photo, 'https://other.invalid/img'], internal: 'private',
  }), { version, enabled: true, actions: ['generate', 'edit'], reservations: { generate: '11000', edit: '9000' }, photo_ids: [photo] });
});
