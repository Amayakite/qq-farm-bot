const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeCollections, travelActivationCandidates } = require('../dist/services/collections');

test('川蜀文创与普通藏品共享快照，激活后继续点亮并显示剩余数量', () => {
    const snapshot = normalizeCollections({
        details: [{
            category: 1, current_score: 1, claimed_reward_score: 0,
            collections: [
                { collection_id: '730011', star_level: 1, own_count: '0' },
                { collection_id: '730012', star_level: 0, own_count: '2' },
            ],
        }],
    });
    const series = snapshot.series.find(row => row.id === 3002);
    assert.equal(series.totalCount, 6);
    assert.equal(series.activatedCount, 1);
    const first = series.items.find(row => row.id === 730011);
    assert.equal(first.activated, true);
    assert.equal(first.ownCount, '0');
    assert.equal(first.image, '/activity-assets/chuanshu/collectIcon/icon_collect_6_1.png');
    assert.deepEqual(travelActivationCandidates(snapshot), [{
        collectionId: 730012, expectedStarLevel: 0, expectedCosts: [{ itemId: 730012, count: 1 }],
    }]);
});

test('旅行自动激活不能消耗货币、额外副本、普通藏品或继续升星', () => {
    const candidate = (id, overrides = {}) => ({
        id, starLevel: 0, canUpgrade: true, nextStarCosts: [{ itemId: id, count: '1' }], ...overrides,
    });
    const items = [
        candidate(729999),
        candidate(730011, { starLevel: 1 }),
        candidate(730012, { canUpgrade: false }),
        candidate(730013, { nextStarCosts: [{ itemId: 730013, count: '2' }] }),
        candidate(730014, { nextStarCosts: [{ itemId: 1001, count: '1' }] }),
        candidate(730015, { nextStarCosts: [{ itemId: 730015, count: '1' }, { itemId: 1001, count: '1' }] }),
        candidate(730016),
    ];
    assert.deepEqual(travelActivationCandidates({ series: [{ items }] }).map(row => row.collectionId), [730016]);
});

test('older snapshots without travel rows cannot hide the built-in series on a subsequent read', () => {
    const snapshot = collections => normalizeCollections({ details: [{ category: 1, collections }] }).series.find(row => row.id === 3002);
    assert.equal(snapshot([]).totalCount, 6);
    assert.equal(snapshot([{ collection_id: '730016', star_level: 1, own_count: '0' }]).activatedCount, 1);
    assert.equal(snapshot([]).activatedCount, 0);
});
