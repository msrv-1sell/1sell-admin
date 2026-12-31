import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';
import * as profiles from '../src/app/integrations/checkout-adapter-data.ts';

const source = await readFile(new URL('../src/app/integrations/checkout-adapter-order-data.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
const order = {};
new Function('require', 'exports', outputText)(name => {
  assert.equal(name, './checkout-adapter-data');
  return profiles;
}, order);

test('neutral seller order retains pickup and door amounts and authorized actions per parcel', () => {
  const shipments = [
    { shipment_id: 'parcel-1', parcel_ids: ['parcel-1'], actions: ['create'], status: null },
    { shipment_id: 'parcel-2', parcel_ids: ['parcel-2'], actions: ['create', 'unexpected'], status: null },
  ];
  const pickup = {
    method: 'carrier', provider: 'fixture-ship', fee: '9.50', delivery_mode: 'pickup_point', address: { display: 'Fixture street 1' },
    label: 'Fixture pickup', pickup_point_code: 'P1', money: { currency: 'EUR', minor_units: 950, scale: 2 },
    eta: { min_days: 2, max_days: 3 }, shipments,
  };
  const rendered = order.projectCarrierOrder(pickup);
  assert.equal(rendered.address, 'Fixture street 1');
  assert.equal(rendered.pickup_point_id, 'P1');
  assert.deepEqual(rendered.money, pickup.money);
  assert.deepEqual(rendered.shipments.map(({ shipment_id, actions }) => ({ shipment_id, actions })), [
    { shipment_id: 'parcel-1', actions: ['create'] }, { shipment_id: 'parcel-2', actions: ['create'] },
  ]);
  assert.equal(order.projectCarrierOrder({ method: pickup.method, provider: 'cdek', fee: '9.50' }), undefined);

  const door = order.projectCarrierOrder({ ...pickup, delivery_mode: 'door', pickup_point_id: 'IGNORED',
    money: { currency: 'EUR', minor_units: 1050, scale: 2 }, label: null });
  assert.equal(door.pickup_point_id, undefined);
  assert.equal(door.money.minor_units, 1050);
  assert.equal(door.address, 'Fixture street 1');
});

test('refund uses the saved money scale, explicit controls and separate receipt status', () => {
  const amount = { currency: 'EUR', minor_units: 950, scale: 2 };
  const state = order.projectRefundState({
    remaining_money: amount, can_full_refund: true, payment_receipt_status: 'succeeded',
    available_lines: [{ line_id: 'delivery', quantity: '1', minor_units: 950 }],
    refunds: [{ refund_id: '00000000-0000-0000-0000-000000000001', status: 'succeeded', receipt_status: 'cancelled',
      money: { currency: 'EUR', minor_units: 250, scale: 2 }, lines: [{ line_id: 'delivery', quantity: '0', minor_units: 250 }] }],
  });
  assert.equal(state.can_full_refund, true);
  assert.equal(state.can_partial_refund, false);
  assert.equal(state.refunds[0].status, 'succeeded');
  assert.equal(state.refunds[0].receipt_status, 'cancelled');
  assert.equal(order.minorUnits('2,50', amount), 250);
  assert.equal(order.minorUnits('1.01', { currency: 'JPY', scale: 0 }), undefined);
  assert.equal(order.formatAdapterMoney({ currency: 'KWD', minor_units: 2501, scale: 3 }, 'en'), 'KWD 2.501');
  assert.deepEqual(order.parseRefundSelection({ lines: [{ line_id: 'delivery', minor_units: 250 }] }),
    { lines: [{ line_id: 'delivery', minor_units: 250 }] });
  assert.equal(order.parseRefundSelection({ lines: [{ line_id: 'delivery', quantity: '1' }] }), undefined);
});

test('installed profile projection ignores secrets and enforces the declared form and package bounds', () => {
  const adapter = { contract: profiles.adapterContract, kind: 'shipping', adapter_id: 'fixture-ship', adapter_version: '1.2.0',
    mode: 'test', title: 'Fixture Ship', countries: ['DE'], currencies: ['EUR'],
    fields: [{ id: 'depot', title: 'Depot', type: 'text', required: true },
      { id: 'credential', title: 'Credential', type: 'secret', required: true },
      { id: 'boxes', title: 'Box limit', type: 'integer', required: false }] };
  const configuration = { profile_id: '00000000-0000-0000-0000-000000000001', version: '00000000-0000-0000-0000-000000000002',
    kind: adapter.kind, adapter_id: adapter.adapter_id, adapter_version: adapter.adapter_version, disabled: false,
    country: 'DE', currency: 'EUR', settings: { depot: 'Berlin', boxes: 2, credential: 'PRIVATE' }, secrets: { credential: 'PRIVATE' } };
  const result = profiles.projectProfiles({ contract: profiles.adapterContract, adapters: [adapter], profiles: [configuration] });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE/);
  assert.equal(profiles.parseProfileData(result.adapters[0], { country: 'DE', currency: 'EUR', settings: { depot: 'Berlin', boxes: '2' },
    secrets: { credential: 'synthetic-only' } }), undefined);
  assert.equal(profiles.parseProfileData(result.adapters[0], { country: 'DE', currency: 'EUR', settings: { depot: 'Berlin', boxes: 2 },
    secrets: { credential: 'synthetic-only' } })?.settings.boxes, 2);
  assert.equal(profiles.projectProfiles({ contract: profiles.adapterContract, adapters: [adapter, adapter], profiles: [] }), undefined);

  const dimensions = { length_mm: 100, width_mm: 80, height_mm: 60 };
  const box = { inner: dimensions, outer: dimensions, tare_g: 0, max_gross_g: 200 };
  assert.deepEqual(profiles.projectPackaging({ origin: 'Hamburg', warehouse_id: 'main', boxes: [box] })?.boxes, [box]);
  assert.equal(profiles.projectPackaging({ origin: 'Hamburg', warehouse_id: 'main', boxes: [{ ...box, tare_g: 201 }] }), undefined);
});

test('seller parcels project saved dimensions, weights and quantities independently of shipment creation', () => {
  const carrier = {
    delivery_mode: 'pickup_point', money: { currency: 'EUR', minor_units: 950, scale: 2 },
    shipments: [{ shipment_id: 'parcel-1', parcel_ids: ['parcel-1'], status: null, actions: ['create'] }],
    parcels: [
      { parcel_id: 'parcel-1', outer_mm: { length: 400, width: 300, height: 200 }, gross_g: 1300,
        volumetric_weight_g: 4800, chargeable_weight_g: 4800,
        items: [{ offer_id: 'first', quantity: 1 }, { offer_id: 'second', quantity: 1 }] },
      { parcel_id: 'parcel-2', outer_mm: { length: 200, width: 150, height: 100 }, gross_g: 650,
        volumetric_weight_g: 600, chargeable_weight_g: 650, items: [{ offer_id: 'first', quantity: 1 }] },
    ],
  };
  const raw = structuredClone(carrier);
  raw.parcels[0].provider_context = 'PRIVATE_PROVIDER_CONTEXT';
  raw.parcels[1].items[0].provider_data = 'RAW_PAYLOAD';
  const projected = order.projectCarrierOrder(raw);
  assert.deepEqual(projected.parcels, carrier.parcels);
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE_PROVIDER_CONTEXT|RAW_PAYLOAD/);

  const prior = order.projectCarrierOrder({ ...carrier, parcels: null });
  assert.deepEqual(prior.parcels, []);
  assert.deepEqual(prior.shipments[0].actions, ['create']);
  const malformed = order.projectCarrierOrder({ ...carrier, parcels: [carrier.parcels[0], carrier.parcels[0]] });
  assert.deepEqual(malformed.parcels, []);
  assert.deepEqual(malformed.shipments[0].actions, ['create']);
});

test('asynchronous shipment actions keep status and authorization independent', () => {
  const shipment = { shipment_id: 'parcel-1', parcel_ids: ['parcel-1'], status: 'created',
    actions: ['prepare_label', 'cancel', 'unknown_action'],
    action_statuses: { label: 'unknown', cancel: 'bad_status', provider_reference: 'PRIVATE' } };
  const carrier = { delivery_mode: 'pickup_point', money: { currency: 'RUB', minor_units: 950, scale: 2 },
    shipments: [shipment] };
  const [projected] = order.projectCarrierOrder(carrier).shipments;
  assert.deepEqual(projected.actions, ['cancel', 'prepare_label']);
  assert.deepEqual(projected.action_statuses, { label: 'unknown' });
  assert.doesNotMatch(JSON.stringify(projected), /PRIVATE/);
  const [ready] = order.projectCarrierOrder({ ...carrier, shipments: [{ ...shipment, actions: ['label'],
    action_statuses: { label: 'succeeded', cancel: 'pending' } }] }).shipments;
  assert.deepEqual(ready.actions, ['label']);
  assert.deepEqual(ready.action_statuses, { label: 'succeeded', cancel: 'pending' });
  const raw = { operation_id: '00000000-0000-0000-0000-000000000001', action: 'label',
    status: 'pending', action_ref: 'PRIVATE' };
  assert.deepEqual(order.projectShipmentAction(raw, 'label'), { status: 'pending' });
  assert.equal(order.projectShipmentAction(raw, 'cancel'), undefined);
  assert.equal(order.projectShipmentAction({ ...raw, status: 'unproven' }, 'label'), undefined);
  assert.equal(order.projectShipmentAction({ ...raw, operation_id: 'unbound' }, 'label'), undefined);
});

test('profile currency scales come only from the server and keep a zero scale', () => {
  const merchant = { contract: profiles.adapterContract, kind: 'shipping', adapter_id: 'merchant-delivery',
    adapter_version: '0.1.0.dev1', mode: 'test', title: 'Merchant delivery', countries: ['RU', 'JP'],
    currencies: ['RUB', 'JPY', 'EUR'], fields: [{ id: 'fee', title: 'Fee', type: 'integer', required: true }] };
  const response = { contract: profiles.adapterContract, adapters: [merchant], profiles: [] };
  assert.equal(profiles.projectProfiles(response).currency_scales, undefined);
  assert.deepEqual(profiles.projectProfiles({ ...response,
    currency_scales: { RUB: 2, JPY: 0, EUR: '2', USD: 2 },
  }).currency_scales, { RUB: 2, JPY: 0 });
  assert.deepEqual(profiles.projectProfiles({ ...response, currency_scales: { RUB: -1, EUR: 3 } }).currency_scales, {});
});

test('checkout manifest projects method labels and known capabilities without altering available profile fields', () => {
  const methods = [{ id: 'card', title: 'Card' }, { id: 'instant', title: 'Instant payment' }];
  const adapter = { contract: profiles.adapterContract, kind: 'payment', adapter_id: 'fixture-pay',
    adapter_version: '1.0.0', mode: 'test', title: 'Test acquirer', countries: ['RU'], currencies: ['RUB'],
    fields: [{ id: 'credential', title: 'Credential', type: 'secret', required: true }],
    methods: methods.map(method => ({ ...method, redirect_url: 'https://private.example.test/' })),
    capabilities: ['payment.start', 'payment.partial-refund', 'payment.refund.partial', 'payment.refund',
      'payment.fiscal-documents', 'shipping.tracking', 'future.flag'] };
  const decode = item => profiles.projectProfiles({ contract: profiles.adapterContract, adapters: [item], profiles: [] }).adapters[0];
  const projected = decode(adapter);
  assert.deepEqual(projected.methods, methods);
  assert.deepEqual(projected.capabilities, ['payment.refund', 'payment.refund.partial', 'payment.fiscal-documents']);
  const older = decode({ ...adapter, methods: undefined, capabilities: undefined });
  assert.deepEqual(older.fields, projected.fields);
  assert.deepEqual(older.methods, []);
  assert.deepEqual(older.capabilities, []);
  assert.deepEqual(decode({ ...adapter, methods: [methods[0], methods[0]] }).methods, []);
  assert.deepEqual(decode({ ...adapter, capabilities: ['payment.refund', { flag: 'payment.fiscal-documents' }] }).capabilities, []);
});

test('regular delivery and pickup do not have carrier operations, even when the fee is zero', () => {
  for (const method of ['delivery', 'pickup', null]) {
    assert.equal(order.hasNoCarrierShipment({ method, address: null, fee: '0.00' }), true);
  }
  assert.equal(order.hasNoCarrierShipment(null), true);
  assert.equal(order.hasNoCarrierShipment({ method: 'delivery', address: 'Example', fee: '120',
    money: { currency: 'JPY', scale: 0, minor_units: 120 } }), true);
  for (const malformed of [undefined, {}, { method: 'carrier' }, { method: 'pickup', address: null },
    { method: 'delivery', address: {}, fee: 0 }, { method: 'delivery', address: null, fee: null, money: {} }]) {
    assert.equal(order.hasNoCarrierShipment(malformed), false);
  }
});

test('seller order exact totals and line prices honor the saved zero scale', () => {
  const yen = order.sellerOrderMoney({ currency: 'JPY', scale: 0, minor_units: 1320 });
  assert.equal(order.formatAdapterMoney(yen, 'ru-RU'), '1\u00a0320\u00a0¥');
  assert.equal(order.formatAdapterMoney(order.sellerItemMoney('1200.00', yen), 'ru-RU'), '1\u00a0200\u00a0¥');
  assert.equal(order.sellerItemMoney('1200.01', yen), undefined);
  const rubles = order.sellerOrderMoney({ currency: 'RUB', scale: 2, minor_units: 192598 }, 'RUB');
  assert.equal(order.formatAdapterMoney(rubles, 'ru-RU'), '1\u00a0925,98\u00a0₽');
  assert.equal(order.sellerItemMoney('1499.9900', rubles).minor_units, 149999);
  assert.equal(order.sellerOrderMoney({ currency: 'JPY', minor_units: 1320 }), undefined);
  assert.equal(order.sellerOrderMoney(yen, 'RUB'), undefined);
});
