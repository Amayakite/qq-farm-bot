const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeAccountConfig, cloneAccountConfig } = require('../dist/models/store/shared-state');

test('new spending controls start disabled and lists belong to each account', () => {
    const base = cloneAccountConfig();
    for (const key of ['ranch_lab_auto', 'ranch_lab_paid', 'rare_shop_auto_refresh', 'rare_shop_allow_diamond'])
        assert.equal(base.automation[key], false, key);
    const first = normalizeAccountConfig({ automation: {
        rare_shop_reward_ids: [21353, '21353'], mystery_shop_reward_ids: ['20017'],
        travel_auto_preferred_dog: '100000000000000001', rare_shop_execute_time: '09:30',
        rare_shop_stagger_minutes: 120,
    } }, base);
    const copy = cloneAccountConfig(first);
    copy.automation.rare_shop_reward_ids.push('123');
    assert.deepEqual(first.automation.rare_shop_reward_ids, ['21353']);
    assert.deepEqual(base.automation.mystery_shop_reward_ids, []);
    assert.equal(first.automation.travel_auto_preferred_dog, '100000000000000001');
    assert.equal(first.automation.rare_shop_execute_time, '09:30');
    assert.equal(first.automation.rare_shop_stagger_minutes, 59);
    assert.throws(() => normalizeAccountConfig({ automation: { rare_shop_reward_ids: ['bad'] } }, base));
});

test('event additions retain plum and map rare seeds', () => {
    const config = require('../dist/config/gameConfig');
    config.loadConfigs();
    assert.equal(config.getPlantBySeedId(20017).name, '黑布林');
    assert.ok(config.getPlantBySeedId(21353));
    assert.ok(config.getItemById(21353));
});
