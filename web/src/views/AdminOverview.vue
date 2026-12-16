<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { useUnsavedEditGuard } from '@/composables/useUnsavedEditGuard'
import { useToastStore } from '@/stores/toast'

interface TenantSummary {
  id: string
  username: string
  status: 'active' | 'disabled'
  expiresAt: number | null
  maxAccounts: number
  accountCount: number
  runningCount: number
  lastLoginAt?: number | null
}

const toast = useToastStore()
const now = useNow({ interval: 60_000 })
const loading = ref(false)
const loaded = ref(false)
const loadError = ref('')
const tenants = ref<TenantSummary[]>([])
const stats = ref<any>({})
const codeStats = ref<any>({})
const announcement = ref('')
const announcementEnabled = ref(false)
const announcementBusy = ref(false)
const announcementLoaded = ref(false)
const savedAnnouncement = ref('')
useUnsavedEditGuard(computed(() => announcementBusy.value || announcement.value !== savedAnnouncement.value))

const alertLimit = 3

const expiring = computed(() => tenants.value
  .filter(tenant => tenant.status === 'active' && tenant.expiresAt && tenant.expiresAt > now.value.getTime() && tenant.expiresAt <= now.value.getTime() + 7 * 86_400_000)
  .sort((a, b) => Number(a.expiresAt) - Number(b.expiresAt)))
const expired = computed(() => tenants.value
  .filter(tenant => tenant.status === 'active' && tenant.expiresAt && tenant.expiresAt <= now.value.getTime())
  .sort((a, b) => Number(b.expiresAt) - Number(a.expiresAt)))
const disabled = computed(() => tenants.value.filter(tenant => tenant.status === 'disabled'))
const alerts = computed(() => {
  const list: Array<{ key: string, text: string, tone?: 'warning' | 'danger' | 'info', to: string, action: string }> = []
  for (const tenant of expired.value.slice(0, alertLimit)) {
    list.push({ key: `tenant-${tenant.id}`, text: `${tenant.username} 已到期`, tone: 'danger', to: `/admin/tenants?manage=${encodeURIComponent(tenant.id)}&action=extend`, action: '延期' })
  }
  if (expired.value.length > alertLimit)
    list.push({ key: 'expired', text: `另有 ${expired.value.length - alertLimit} 位用户已到期`, to: '/admin/tenants?filter=expired', action: '查看全部' })
  for (const tenant of expiring.value.slice(0, alertLimit)) {
    const id = encodeURIComponent(tenant.id)
    list.push({ key: `tenant-${tenant.id}`, text: `${tenant.username} 将在 ${remainingDays(tenant.expiresAt)}内到期`, tone: 'warning', to: `/admin/tenants?tab=codes&tenant=${id}&issue=renew&target=${id}`, action: '发续费码' })
  }
  if (expiring.value.length > alertLimit)
    list.push({ key: 'expiring', text: `另有 ${expiring.value.length - alertLimit} 位用户将在 7 天内到期`, to: '/admin/tenants?filter=expiring', action: '查看全部' })
  if (disabled.value.length)
    list.push({ key: 'disabled', text: `${disabled.value.length} 位用户已停用`, tone: 'info', to: '/admin/tenants?filter=disabled', action: '查看' })
  return list
})

const cards = computed(() => [
  { label: '有效用户', value: stats.value.activeTenantCount || 0, total: stats.value.tenantCount || 0, to: '/admin/tenants' },
  { label: '可用激活码', value: codeStats.value.unused || 0, total: codeStats.value.total || 0, to: '/admin/tenants?tab=codes' },
  { label: '托管中账号', value: stats.value.runningCount || 0, total: stats.value.accountCount || 0, to: '/admin/tenants' },
])
const recentTenants = computed(() => tenants.value
  .slice()
  .sort((a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0))
  .slice(0, 8))
const management = [
  { label: '用户管理', icon: 'i-carbon-user-multiple', to: '/admin/tenants' },
  { label: '激活码与续费码', icon: 'i-carbon-ticket', to: '/admin/tenants?tab=codes' },
  { label: '操作记录', icon: 'i-carbon-time', to: '/admin/tenants?tab=audit' },
  { label: '外观设置', icon: 'i-carbon-color-palette', to: '/admin/appearance' },
  { label: '系统设置', icon: 'i-carbon-settings', to: '/settings?tab=system' },
]

function formatDate(value: number | null | undefined): string {
  if (!value)
    return '永久'
  return new Date(value).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
}

function remainingDays(value: number | null | undefined): string {
  if (!value)
    return '永久'
  const days = Math.ceil((value - now.value.getTime()) / 86_400_000)
  if (days <= 0)
    return '已到期'
  return `${days} 天`
}

function tenantStatus(tenant: TenantSummary): { label: string, className: string } {
  if (tenant.status === 'disabled')
    return { label: '已停用', className: 'status-disabled' }
  if (tenant.expiresAt && tenant.expiresAt <= now.value.getTime())
    return { label: '已到期', className: 'status-expired' }
  return { label: '正常', className: 'status-active' }
}

async function load() {
  if (loading.value)
    return
  loading.value = true
  loadError.value = ''
  try {
    const { data } = await api.get('/api/admin/overview')
    if (data?.ok) {
      tenants.value = data.data.tenants || []
      stats.value = data.data
      codeStats.value = data.data.codes || {}
      loaded.value = true
    }
    else {
      loadError.value = getApiErrorMessage(data, '加载失败')
      toast.error(loadError.value)
    }
  }
  catch (error: any) {
    loadError.value = getApiErrorMessage(error, '加载失败')
    toast.error(loadError.value)
  }
  finally {
    loading.value = false
  }
}

async function loadAnnouncement() {
  try {
    const { data } = await api.get('/api/admin/announcement')
    if (!data?.ok) throw new Error(getApiErrorMessage(data, '加载公告失败'))
    announcement.value = data.data.content || ''
    savedAnnouncement.value = announcement.value
    announcementEnabled.value = data.data.enabled === true
    announcementLoaded.value = true
  } catch (error) { toast.error(getApiErrorMessage(error, '加载公告失败')) }
}

async function saveAnnouncement(enabled: boolean) {
  if (announcementBusy.value || !announcementLoaded.value) return
  announcementBusy.value = true
  try {
    const { data } = await api.put('/api/admin/announcement', { content: announcement.value, enabled })
    if (!data?.ok) throw new Error(getApiErrorMessage(data, '保存公告失败'))
    announcement.value = data.data.content
    savedAnnouncement.value = announcement.value
    announcementEnabled.value = data.data.enabled
    toast.success(enabled ? '公告已发布' : '公告已隐藏')
  } catch (error) { toast.error(getApiErrorMessage(error, '保存公告失败')) }
  finally { announcementBusy.value = false }
}

onMounted(() => {
  void load()
  void loadAnnouncement()
})
</script>

<template>
  <div class="admin-home">
    <section aria-labelledby="admin-overview-title">
      <div class="section-heading overview-heading">
        <h2 id="admin-overview-title">运行概览</h2>
        <div class="overview-actions">
          <button type="button" class="section-link" :disabled="loading" :aria-busy="loading" @click="load">
            <span class="i-carbon-renew" aria-hidden="true" />刷新
          </button>
          <BaseButton variant="primary" to="/admin/tenants?tab=codes&issue=new">
            <template #icon><span class="i-carbon-add" /></template>
            生成激活码
          </BaseButton>
        </div>
      </div>
      <p v-if="loadError" role="alert" class="inset-group p-4 text-[var(--ui-danger)]">
        概览加载失败，{{ loadError }}
      </p>
      <div v-if="loaded" class="overview-stats inset-group">
        <RouterLink v-for="card in cards" :key="card.label" :to="card.to">
          <span>{{ card.label }} <span class="i-carbon-chevron-right" aria-hidden="true" /></span>
          <div><strong>{{ card.value }}</strong><small> / {{ card.total }}</small></div>
        </RouterLink>
      </div>
      <p v-else-if="loading" role="status" class="inset-group p-4 text-gray-500">正在读取概览…</p>
    </section>

    <div class="admin-columns">
      <div class="admin-primary">
        <section v-if="loaded" aria-labelledby="attention-title">
          <div class="section-heading">
            <h2 id="attention-title">到期与停用</h2>
            <RouterLink v-if="expiring.length && expiring.length <= alertLimit" class="section-link" to="/admin/tenants?filter=expiring">
              7 天内到期名单
            </RouterLink>
          </div>
          <div class="inset-group">
            <div v-for="alert in alerts" :key="alert.key" class="inset-row">
              <span v-if="alert.tone" class="alert-dot" :class="alert.tone" />
              <span class="alert-label" :class="{ muted: !alert.tone }">{{ alert.text }}</span>
              <RouterLink class="section-link" :to="alert.to">{{ alert.action }}</RouterLink>
            </div>
            <div v-if="!alerts.length" class="inset-row status-active">
              <span class="i-carbon-checkmark-filled" />
              <span class="muted">暂无到期或停用提醒</span>
            </div>
          </div>
        </section>

        <section v-if="loaded" aria-labelledby="recent-title">
          <div class="section-heading">
            <h2 id="recent-title">最近用户</h2>
            <RouterLink class="section-link" to="/admin/tenants">全部用户</RouterLink>
          </div>
          <div class="inset-group">
            <div v-if="!tenants.length" class="inset-row muted">生成激活码，邀请第一位用户注册。</div>
            <template v-else>
              <div class="tenant-row tenant-head" aria-hidden="true">
                <span>用户名</span>
                <span>状态</span>
                <span>有效期至</span>
                <span>账号配额</span>
                <span>最近登录</span>
              </div>
              <RouterLink
                v-for="tenant in recentTenants" :key="tenant.id" class="tenant-row"
                :to="{ path: '/admin/tenants', query: { manage: tenant.id } }"
              >
                <span class="tenant-name" :title="tenant.username">{{ tenant.username }}</span>
                <span class="tenant-status" :class="tenantStatus(tenant).className">{{ tenantStatus(tenant).label }}</span>
                <span class="expires"><span class="mobile-label">有效期至 </span>{{ formatDate(tenant.expiresAt) }}</span>
                <span class="quota"><span class="mobile-label">账号 </span>{{ tenant.accountCount }} / {{ tenant.maxAccounts }}</span>
                <span class="last-login"><span class="mobile-label">最近登录 </span>{{ tenant.lastLoginAt ? formatDate(tenant.lastLoginAt) : '从未登录' }}</span>
                <span class="i-carbon-chevron-right" aria-hidden="true" />
              </RouterLink>
            </template>
          </div>
        </section>
      </div>

      <div class="admin-secondary">
        <nav aria-labelledby="admin-actions-title">
          <div class="section-heading"><h2 id="admin-actions-title">常用操作</h2></div>
          <div class="inset-group">
            <RouterLink v-for="entry in management" :key="entry.to" class="inset-row action-row" :to="entry.to">
              <span :class="entry.icon" aria-hidden="true" />
              <span>{{ entry.label }}</span>
              <span class="i-carbon-chevron-right" aria-hidden="true" />
            </RouterLink>
            <details class="inset-row announcement">
              <summary class="action-row">
                <span class="i-carbon-notification" aria-hidden="true" />
                用户公告
                <span class="muted">
                  {{ announcementLoaded ? (announcementEnabled ? '已发布' : '未发布') : '未读取' }}
                </span>
                <span class="i-carbon-chevron-right" aria-hidden="true" />
              </summary>
              <BaseTextarea
                v-model="announcement" label="发布后显示在用户首页" :rows="4" :maxlength="2000"
                :disabled="!announcementLoaded || announcementBusy" placeholder="输入公告内容"
              />
              <div class="announcement-actions">
                <BaseButton v-if="!announcementLoaded" variant="secondary" size="sm" @click="loadAnnouncement">重新读取</BaseButton>
                <template v-else>
                  <BaseButton variant="secondary" size="sm" :disabled="!announcementEnabled || announcementBusy" @click="saveAnnouncement(false)">隐藏公告</BaseButton>
                  <BaseButton variant="primary" size="sm" :loading="announcementBusy" :disabled="!announcement.trim()" @click="saveAnnouncement(true)">发布公告</BaseButton>
                </template>
              </div>
            </details>
          </div>
        </nav>

        <nav aria-label="我的游戏">
          <div class="section-heading"><h2>我的游戏</h2></div>
          <div class="inset-group">
            <RouterLink class="inset-row action-row" to="/">
              <span class="i-carbon-sprout" />进入农场<span class="i-carbon-chevron-right" />
            </RouterLink>
            <RouterLink class="inset-row action-row" to="/ranch">
              <span class="i-farm-barn" />进入牧场<span class="i-carbon-chevron-right" />
            </RouterLink>
          </div>
        </nav>
      </div>
    </div>
  </div>
</template>

<style scoped>
.admin-home,
.admin-primary,
.admin-secondary {
  display: grid;
  align-content: start;
  gap: 18px;
  min-width: 0;
}

.overview-heading {
  flex-wrap: wrap;
  margin-bottom: 14px;
}

.overview-actions,
.announcement-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 16px;
}

.overview-stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  padding: 20px 0;
}

.overview-stats a {
  padding-inline: clamp(16px, 2vw, 28px);
  color: var(--ui-ink);
  text-decoration: none;
  font-variant-numeric: tabular-nums;
}

.overview-stats a + a {
  border-left: 1px solid var(--ui-border);
}

.overview-stats a > span {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ui-muted);
  font-size: 14px;
}

.overview-stats strong {
  font-size: clamp(26px, 2.4vw, 32px);
  line-height: 1.35;
  font-weight: var(--fw-650);
  letter-spacing: -0.03em;
}

.overview-stats small {
  color: var(--ui-muted);
  font-size: 15px;
}

.overview-stats a:hover > span,
.action-row:hover,
.tenant-row:hover .tenant-name {
  color: var(--ui-primary);
}

.admin-columns {
  display: grid;
  gap: clamp(16px, 2vw, 28px);
  grid-template-columns: minmax(0, 1.9fr) minmax(295px, 1fr);
}

.inset-row {
  padding-block: 5px;
}

.alert-dot {
  width: 7px;
  height: 7px;
  flex: none;
  background: var(--ui-subtle);
  border-radius: 50%;
}

.alert-dot.warning { background: var(--ui-warning); }
.alert-dot.danger { background: var(--ui-danger); }

.alert-label {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.status-active { color: var(--ui-success); }
.status-disabled { color: var(--ui-danger); }
.status-expired { color: var(--ui-danger); }
.muted { color: var(--ui-muted); }

.tenant-row {
  display: grid;
  align-items: center;
  gap: 10px;
  grid-template-columns: minmax(76px, 1fr) 48px 94px 64px 94px 16px;
  padding: 16px var(--group-inset) 16px 0;
  margin-left: var(--group-inset);
  color: var(--ui-ink);
  text-decoration: none;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.tenant-row + .tenant-row {
  border-top: 1px solid var(--ui-border);
}

.tenant-name {
  font-weight: var(--fw-600);
  font-size: 14px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mobile-label {
  display: none;
}

.tenant-head {
  color: var(--ui-muted);
  font-size: 12px;
}

.action-row {
  display: flex;
  align-items: center;
  gap: 12px;
  color: var(--ui-ink);
  text-decoration: none;
  font-size: 15px;
  cursor: pointer;
}

.action-row > span:first-child {
  flex: none;
  font-size: 18px;
  color: var(--ui-primary);
}

.action-row .i-carbon-chevron-right,
.tenant-row .i-carbon-chevron-right {
  color: var(--ui-subtle);
  margin-left: auto;
  font-size: 13px;
}

.announcement {
  display: block;
  padding-block: 0;
}

.announcement summary {
  line-height: 52px;
  list-style: none;
}

.announcement summary::-webkit-details-marker {
  display: none;
}

.announcement summary .muted {
  font-size: 12px;
}

.announcement[open] .i-carbon-chevron-right {
  transform: rotate(90deg);
}

.announcement-actions {
  padding: 16px 0;
  justify-content: flex-end;
}

@media (max-width: 850px), (min-width: 1024px) and (max-width: 1100px) {
  .admin-columns {
    grid-template-columns: minmax(0, 1fr);
  }

  .admin-primary:empty {
    display: none;
  }
}

@media (max-width: 600px) {
  .admin-home,
  .admin-primary,
  .admin-secondary {
    gap: 12px;
  }

  .overview-heading {
    margin-bottom: 8px;
  }

  .overview-actions {
    gap: 10px;
  }

  .overview-stats {
    padding: 16px 0;
  }

  .overview-stats a {
    padding: 0 6px;
    text-align: center;
  }

  .overview-stats a > span {
    justify-content: center;
    font-size: 12px;
  }

  .overview-stats div {
    line-height: 1.4;
  }

  .overview-stats strong {
    font-size: 23px;
  }

  .overview-stats small {
    font-size: 13px;
    white-space: nowrap;
  }

  .tenant-row {
    grid-template-columns: minmax(0, 1fr) auto 16px;
    grid-template-areas: 'name status arrow' 'expiry quota arrow' 'login login arrow';
    gap: 3px 8px;
    padding-block: 14px;
    color: var(--ui-muted);
    font-size: 12px;
  }

  .tenant-head,
  .overview-stats .i-carbon-chevron-right {
    display: none;
  }

  .tenant-name {
    grid-area: name;
    color: var(--ui-ink);
    font-size: 15px;
  }

  .tenant-status { grid-area: status; justify-self: end; }
  .expires { grid-area: expiry; }
  .quota { grid-area: quota; }
  .last-login { grid-area: login; }
  .tenant-row .i-carbon-chevron-right { grid-area: arrow; }
  .mobile-label { display: inline; }
}
</style>
