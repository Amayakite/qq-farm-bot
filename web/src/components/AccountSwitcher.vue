<script setup lang="ts">
import type { Account, HostingStatus } from '@/stores/account'
import { NCard } from 'naive-ui/es/card'
import { NModal } from 'naive-ui/es/modal'
import { computed } from 'vue'
import AccountModal from '@/components/AccountModal.vue'
import RemarkModal from '@/components/RemarkModal.vue'
import AccountAvatar from '@/components/ui/AccountAvatar.vue'
import { useAccountDialogs } from '@/composables/useAccountDialogs'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { getPlatformLabel, hostingLabel, useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useStatusStore } from '@/stores/status'

const store = useAccountStore()
const app = useAppStore()
const status = useStatusStore()
const { pickerOpen, editorOpen, editing, editAccount, closeEditor, remark, editRemark } = useAccountDialogs()
useUnsavedEditGuard(computed(() => editorOpen.value || !!remark.value))

function select(account: Account) {
  store.selectAccount(String(account.id))
  pickerOpen.value = false
  app.closeSidebar()
}

function accountPhase(account: Account): HostingStatus['phase'] {
  const live = status.status
  const hosting = (String(live?.accountId) === String(account.id) && live?.hosting) || account.hosting
  if (hosting?.needsCode)
    return 'relogin_required'
  return hosting?.phase || (account.running ? 'connecting' : 'stopped')
}

async function refresh() {
  await store.fetchAccounts()
  const id = store.currentAccount?.id
  if (!status.realtimeConnected && !status.loading && id)
    await status.fetchStatus(String(id))
}

function onSaved() {
  closeEditor()
  app.closeSidebar()
  void refresh()
}
</script>

<template>
  <NModal v-model:show="pickerOpen">
    <NCard
      title="游戏账号" class="account-picker" role="dialog" aria-modal="true" aria-label="游戏账号"
      :bordered="false" closable @close="pickerOpen = false"
    >
      <div class="account-list">
        <div v-for="account in store.accounts" :key="account.id" class="account-row">
          <button
            type="button"
            class="account-action"
            :aria-pressed="String(store.currentAccountId) === String(account.id)"
            @click="select(account)"
          >
            <AccountAvatar :account="account" />
            <span class="account-name">
              <strong>
                {{ account.name || account.nick || account.uin }}
                <span v-if="account.nick && account.name && account.name !== account.nick">（{{ account.nick }}）</span>
              </strong>
              <small>
                {{ getPlatformLabel(account.platform) }} {{ account.uin || account.id }} · {{ hostingLabel(accountPhase(account)) }}
              </small>
            </span>
            <span v-if="String(store.currentAccountId) === String(account.id)" class="i-carbon-checkmark" aria-label="当前" />
          </button>
          <button
            v-if="accountPhase(account) === 'relogin_required'" class="section-link" type="button"
            @click="editAccount(account)"
          >
            重新登录
          </button>
          <button type="button" class="edit-name" title="修改备注" :aria-label="`修改 ${account.name} 备注`" @click="editRemark(account)">
            <span class="i-carbon-edit" />
          </button>
        </div>
        <p v-if="!store.accounts.length" class="py-5 text-center text-sm text-gray-500">
          {{ store.loading ? '正在读取账号…' : '还没有游戏账号' }}
        </p>
      </div>
      <div class="account-links">
        <RouterLink class="section-link" to="/settings?tab=account" @click="pickerOpen = false; app.closeSidebar()">
          管理账号
        </RouterLink>
        <button type="button" class="section-link" @click="editAccount()">
          <span class="i-carbon-add" /> 添加账号
        </button>
      </div>
    </NCard>
  </NModal>
  <AccountModal v-if="editorOpen" :key="editing?.id || 'new'" :show="editorOpen" :edit-data="editing" @close="closeEditor" @saved="onSaved" />
  <RemarkModal :show="!!remark" :account="remark" @close="remark = null" @saved="refresh" />
</template>

<style scoped>
.account-picker {
  width: min(440px, calc(100vw - 28px));
  max-height: calc(100dvh - 48px);
  overflow-y: auto;
  --n-padding-bottom: 12px !important;
}

.account-list {
  max-height: 52dvh;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.account-row,
.account-action,
.account-links {
  display: flex;
  align-items: center;
  gap: 10px;
}

.account-row + .account-row,
.account-links {
  border-top: 1px solid var(--ui-border);
}

.account-action {
  min-width: 0;
  flex: 1;
  padding: 12px 0;
  text-align: left;
}

.account-name {
  flex: 1;
  min-width: 0;
}

.account-name strong {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 15px;
  font-weight: var(--fw-600);
}

.account-name small {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: var(--ui-muted);
  overflow-wrap: anywhere;
}

.account-action[aria-pressed='true'],
.account-action:hover,
.edit-name:hover {
  color: var(--ui-primary);
}

.edit-name {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-right: -6px;
  font-size: 16px;
  color: var(--ui-muted);
}

.account-links {
  justify-content: space-between;
  padding-top: 10px;
}
</style>
