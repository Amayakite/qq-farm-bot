<script setup lang="ts">
import type { CollectionItem } from '@/stores/collections'
import type { TravelCollectionDto } from '@/stores/travel'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { ChuanshuMapTab, ChuanshuMemoryTab, ChuanshuTripTab } from '@/components/activity/gameplays/chuanshu'
import { useAccountStore } from '@/stores/account'
import { useCollectionsStore } from '@/stores/collections'
import { useToastStore } from '@/stores/toast'
import { useTravelStore } from '@/stores/travel'

type TravelTab = 'trip' | 'map' | 'memory' | 'coop' | 'diary'

const accountStore = useAccountStore()
const travelStore = useTravelStore()
const collectionsStore = useCollectionsStore()
const toast = useToastStore()
const { data: collectionSnapshot } = storeToRefs(collectionsStore)
const { currentAccountId } = storeToRefs(accountStore)
const { activity, loading, error, pending, memoryLoaded, memoryLoading, memoryError, loadedAccountId } = storeToRefs(travelStore)

/** 接受邀请后待出发的同游伙伴：服务端没有独立的「接受」接口，出发时把 uid + 邀请码一起带上即可。 */
const companion = ref<{ uid: string, trip: number, inviteCode: string, nickname: string } | null>(null)

defineEmits<{ pass: [] }>()

const TABS: Array<{ key: TravelTab, label: string, short: string }> = [
  { key: 'trip', label: '宠物旅行', short: '行程' },
  { key: 'coop', label: '同游', short: '同游' },
  { key: 'map', label: '游历地图', short: '地图' },
  { key: 'memory', label: '旅行纪念', short: '纪念册' },
  { key: 'diary', label: '游历日记', short: '日记' },
]

const activeTab = ref<TravelTab>('trip')

function accountId() {
  return String(currentAccountId.value || '')
}

/** 旅行中「自己」的那张头像：账号资料里的头像与昵称 */
const selfAvatar = computed(() => String(accountStore.currentAccount?.avatar || ''))
const selfName = computed(() => String(accountStore.currentAccount?.nick || accountStore.currentAccount?.name || '我'))

const pendingMap = computed<Record<string, boolean>>(() => pending.value ?? {})

const viewingMemory = computed(() => ['memory', 'map', 'diary'].includes(activeTab.value))
const sectionError = computed(() => viewingMemory.value ? memoryError.value : error.value)
const refreshing = computed(() => loading.value || memoryLoading.value)

function refreshMemory() {
  const id = accountId()
  if (!id || id !== loadedAccountId.value || memoryLoading.value)
    return
  void travelStore.loadMemory(id)
  void collectionsStore.fetch(id)
}

function refresh() {
  if (!accountId())
    return
  if (viewingMemory.value && loadedAccountId.value === accountId())
    refreshMemory()
  else
    void travelStore.load(accountId(), true)
}

watch(currentAccountId, () => {
  companion.value = null
  activeTab.value = 'trip'
  refresh()
}, { immediate: true, flush: 'sync' })

// 初次展示只取行程。地图、纪念页和日记共享一份快照，三者间切换不重复请求。
watch([viewingMemory, loadedAccountId], ([visible, id]) => {
  if (visible && id === accountId())
    refreshMemory()
})

/** 把藏品系统的真实星级/持有/展示状态覆盖到川蜀藏品 DTO 上 */
const memoryActivity = computed(() => {
  const base = activity.value
  if (!base)
    return base
  const live = new Map<number, CollectionItem>()
  for (const series of collectionSnapshot.value?.series ?? []) {
    for (const item of series.items ?? [])
      live.set(Number(item.id), item)
  }
  if (!live.size)
    return base
  return {
    ...base,
    collections: (base.collections ?? []).map((row) => {
      const state = live.get(Number(row.id))
      if (!state)
        return row
      return {
        ...row,
        count: Number(state.ownCount) || 0,
        owned: state.starLevel > 0 || Number(state.ownCount) > 0,
        starLevel: Number(state.starLevel) || 0,
        maxStarLevel: state.maxStarLevel,
        activated: !!state.activated,
        displayed: !!state.displayed,
        canUpgrade: !!state.canUpgrade,
        unlocked: !!state.unlocked,
        nextStarCosts: state.nextStarCosts.map(cost => ({ ...cost, count: Number(cost.count) })),
        score: Number(state.score) || 0,
      }
    }),
  }
})

async function operate(action: 'upgrade' | 'display', input: Record<string, unknown>, success: string) {
  const result = await collectionsStore.operate(accountId(), action, input)
  if (result.stale)
    return
  if (result.ok)
    toast.success(result.data?.skipped ? '藏品状态已更新' : success)
  else
    toast.error(result.error || '藏品操作失败，请刷新后重试')
}
function upgradeCollection(item: TravelCollectionDto) {
  const expectedStarLevel = Number(item.starLevel) || 0
  void operate('upgrade', {
    collectionId: Number(item.id),
    expectedStarLevel,
    expectedCosts: (item.nextStarCosts ?? []).map(cost => ({ itemId: cost.itemId, count: cost.count })),
  }, expectedStarLevel ? '藏品已升星' : '已点亮藏品')
}
function displayCollection(item: TravelCollectionDto, displayed: boolean) {
  void operate('display', {
    collectionId: Number(item.id),
    displayed,
    expectedDisplayItemId: collectionSnapshot.value?.display?.itemId ?? '0',
  }, displayed ? '已展示藏品' : '已取消展示')
}
function reloadCollections() {
  void collectionsStore.fetch(accountId())
}

function place(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, companionTrip?: number, inviteCode?: string }) {
  travelStore.place(accountId(), input).then((result) => {
    if (result)
      companion.value = null
  }).catch(() => {})
}
/**
 * 出发前要收回看家的狗再出发。
 * 守护与旅行只对**同一只狗**互斥（抓包「看护和收回.har」：另一只狗在旅行时
 * 仍可对空闲狗 DeployDog），所以只有当选中的出游狗就是看家那只时才需要
 * WithdrawDog → PlaceItem；否则直接出发，别把用户正在看家的狗收掉。
 */
async function recallAndPlace(input: { foodId: string, foodCount?: number, toyId: string, dogId: string, companionUid?: string, companionTrip?: number, inviteCode?: string }) {
  const id = accountId()
  const guardId = String(activity.value?.guardDogId || '')
  if (guardId && guardId === String(input.dogId)) {
    // mutate 失败返回 null（并已弹失败 toast），收回没成功就别继续出发
    const withdrawn = await travelStore.withdrawGuardDog(accountId())
    if (!withdrawn || accountId() !== id)
      return
  }
  place(input)
}
/** 行囊食物购买：缺货卡片点开弹层，确认后按 goods_id + 份数发 BuyGoods。 */
function buyFood(input: { goodsId: string, count: number }) {
  travelStore.buyFood(accountId(), input)
}
/** 领取宠物寄回的信件奖励（ClaimLetter），成功后 store 会刷新。 */
function claimLetter() {
  travelStore.claimLetter(accountId())
}
/** 归家后的游历结算（ClaimSettle）：点领取把本次旅行奖励与游历经验入账。 */
function claimSettle() {
  travelStore.claimSettle(accountId())
}
/** 启用看护：另一只狗在旅行中也能启用空闲的这只（守护与旅行只对同一只狗互斥）。 */
function deployDog(dogId: string) {
  if (!dogId)
    return
  travelStore.deployGuardDog(accountId(), dogId)
}
/** 收回守护中的宠物犬，收回后同一只狗才能出门旅行。 */
function withdrawDog() {
  travelStore.withdrawGuardDog(accountId())
}
/** 明信片：用卡牌碎片解锁 / 查好友持卡（CardBookService） */
function unlockCard(cardId: string) {
  if (!cardId)
    return
  travelStore.unlockCard(accountId(), cardId)
}
function loadCardHolders(cardId: string) {
  if (!cardId)
    return
  travelStore.loadCardHolders(accountId(), cardId)
}
/** 明信片社交：求卡 / 赠送 / 收取赠卡 / 同意求卡 / 谢绝求卡 / 标为已读 */
function requestCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.requestCard(accountId(), uid, cardId)
}
function giftCard(uid: string, cardId: string) {
  if (!uid || !cardId)
    return
  travelStore.giftCard(accountId(), uid, cardId)
}
function claimCardGift(message: string) {
  if (!message)
    return
  travelStore.claimCardGift(accountId(), message)
}
function agreeCardRequest(message: string) {
  if (!message)
    return
  travelStore.agreeCardRequest(accountId(), message)
}
function declineCardRequest(message: string) {
  if (!message)
    return
  travelStore.declineCardRequest(accountId(), message)
}
function markCardsRead(ids: string[]) {
  if (!ids?.length)
    return
  travelStore.markCardsRead(accountId(), ids)
}
function claimBookProgress(target: number) {
  travelStore.claimBookProgress(accountId(), target)
}
function joinPartner(partner: { uid: string, trip: number, inviteCode: string, nickname: string }) {
  companion.value = partner
  activeTab.value = 'trip'
}
function unjoinPartner() {
  companion.value = null
}
function invite(uid: string) {
  travelStore.sendInvite(accountId(), uid)
}
function claimInitial() {
  travelStore.claimInitial(accountId())
}
</script>

<template>
  <div class="pet-travel">
    <div class="pet-travel__bar">
      <nav class="pet-travel__tabs" role="tablist" aria-label="旅行内容">
        <button
          v-for="tab in TABS"
          :key="tab.key"
          type="button"
          role="tab"
          class="pet-travel__tab"
          :class="{ 'pet-travel__tab--on': activeTab === tab.key }"
          :aria-label="tab.label"
          :aria-selected="activeTab === tab.key"
          @click="activeTab = tab.key"
        >
          <span class="pet-travel__full">{{ tab.label }}</span>
          <span class="pet-travel__short">{{ tab.short }}</span>
        </button>
      </nav>
      <div class="pet-travel__actions">
        <button type="button" @click="$emit('pass')">
          <span class="i-carbon-gift" aria-hidden="true" />
          川蜀纪行奖励
        </button>
        <button v-if="currentAccountId" type="button" :disabled="refreshing" @click="refresh">
          <span class="i-carbon-renew" :class="{ 'animate-spin': refreshing }" aria-hidden="true" />
          {{ refreshing ? '刷新中' : '刷新' }}
        </button>
      </div>
    </div>


    <div v-if="!currentAccountId" class="pet-travel__state">
      请先选择账号
    </div>
    <div v-else-if="loading && !activity" class="pet-travel__state">
      正在读取旅行状态…
    </div>
    <div v-else-if="error && !activity" class="pet-travel__state pet-travel__state--error">
      <span>{{ error }}</span>
      <button type="button" @click="refresh">
        重试
      </button>
    </div>

    <div v-else-if="activity" :key="currentAccountId" class="pet-travel__body">
      <div v-if="sectionError" class="pet-travel__note" role="status">
        {{ sectionError }}
        <button type="button" :disabled="refreshing" @click="refresh">重试</button>
      </div>
      <div v-else-if="viewingMemory && !memoryLoaded" class="pet-travel__state" role="status">
        正在读取旅行纪念…
      </div>
      <div v-else-if="activeTab === 'coop' && activity.invites.degraded" class="pet-travel__note" role="status">
        部分邀请暂时未更新，请稍后刷新。
      </div>
      <div v-else-if="viewingMemory && collectionsStore.error" class="pet-travel__note" role="status">
        {{ collectionsStore.error }}
        <button type="button" :disabled="collectionsStore.loading" @click="reloadCollections">重新读取藏品</button>
      </div>
      <ChuanshuTripTab
        v-if="activeTab === 'trip' || activeTab === 'coop'"
        :section="activeTab === 'coop' ? 'coop' : 'main'"
        :activity="activity"
        :pending="pendingMap"
        :companion="companion"
        :self-avatar="selfAvatar"
        :self-name="selfName"
        :letter-log="travelStore.letterLog"
        @place="place"
        @recall-place="recallAndPlace"
        @invite="invite"
        @join="joinPartner"
        @unjoin="unjoinPartner"
        @initial="claimInitial"
        @withdraw-dog="withdrawDog"
        @deploy-dog="deployDog"
        @claim-letter="claimLetter"
        @claim-settle="claimSettle"
        @buy-food="buyFood"
      />
      <ChuanshuMapTab v-else-if="memoryLoaded && activeTab === 'map'" :activity="memoryActivity" />
      <ChuanshuMemoryTab
        v-else-if="memoryLoaded && (activeTab === 'memory' || activeTab === 'diary')"
        :key="activeTab"
        :section="activeTab === 'diary' ? 'diary' : 'memory'"
        :activity="memoryActivity"
        :card-holders="travelStore.cardHolders"
        :pending="pendingMap"
        :collection-pending="collectionsStore.pending || undefined"
        @unlock-card="unlockCard"
        @load-holders="loadCardHolders"
        @request-card="requestCard"
        @gift-card="giftCard"
        @claim-gift="claimCardGift"
        @agree-request="agreeCardRequest"
        @decline-request="declineCardRequest"
        @mark-read="markCardsRead"
        @claim-progress="claimBookProgress"
        @upgrade-collection="upgradeCollection"
        @display-collection="displayCollection"
        @reload-collections="reloadCollections"
      />
    </div>
  </div>
</template>

<style scoped>
.pet-travel {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
  color: var(--ui-ink);
}
.pet-travel__bar,
.pet-travel__actions,
.pet-travel__actions button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pet-travel__actions {
  flex: none;
}
.pet-travel__actions button {
  min-height: 44px;
  padding-inline: 6px;
  color: var(--ui-primary);
  font-size: 14px;
}
.pet-travel__actions button:disabled {
  opacity: .65;
}
.pet-travel__short {
  display: none;
}
.pet-travel__tabs {
  display: flex;
  gap: 4px;
  padding: 0 2px;
  border-bottom: 1px solid var(--ui-border);
  overflow-x: auto;
  scrollbar-width: none;
}
.pet-travel__note button {
  flex: none;
  margin-left: auto;
  padding: 8px 10px;
  border: 0;
  background: transparent;
  color: var(--ui-primary);
  cursor: pointer;
  font-size: 13px;
}
.pet-travel__note {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border-radius: 12px;
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
  font-size: 13px;
}
.pet-travel__tabs::-webkit-scrollbar {
  display: none;
}
.pet-travel__tab {
  position: relative;
  padding: 9px 14px 10px;
  border: none;
  min-height: 44px;
  font-size: 14px;
  color: var(--ui-muted);
  background: transparent;
  cursor: pointer;
  white-space: nowrap;
}
.pet-travel__tab:hover {
  color: var(--ui-ink);
}
.pet-travel__tab--on {
  color: var(--ui-ink);
  font-weight: var(--fw-700);
}
.pet-travel__tab--on::after {
  content: '';
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: -1px;
  height: 2px;
  border-radius: 2px;
  background: var(--ui-primary);
}
.pet-travel__state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 48px 16px;
  font-size: 12.5px;
  color: var(--ui-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.pet-travel__state--error {
  color: var(--ui-danger);
}
.pet-travel__state button {
  padding: 5px 14px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  font-size: 11.5px;
  color: var(--ui-ink);
  background: var(--ui-surface-solid);
  cursor: pointer;
}
.pet-travel__body {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 12px;
}
@media (max-width: 780px) {
  .pet-travel__bar {
    flex-direction: column-reverse;
    align-items: stretch;
    gap: 0;
  }
  .pet-travel__tab {
    flex: 1;
    padding-inline: 0;
  }
  .pet-travel__tab--on::after {
    inset-inline: 12%;
  }
}
@media (max-width: 440px) {
  .pet-travel__full {
    display: none;
  }
  .pet-travel__short {
    display: inline;
  }
}
</style>
