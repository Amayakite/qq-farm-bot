<script setup lang="ts">
import { useNow } from '@vueuse/core'
import { computed, onMounted, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import AuthLayout from '@/layouts/AuthLayout.vue'
import { usePublicConfigStore } from '@/stores/public-config'
import { useUserStore } from '@/stores/user'

declare const __APP_VERSION__: string

const userStore = useUserStore()
const publicConfig = usePublicConfigStore()
const route = useRoute()
const appVersion = __APP_VERSION__
const gameVersion = ref('')
const wxGameVersion = ref('')
const username = ref('')
const password = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const mustChangePassword = computed(() => userStore.userInfo?.mustChangePassword === true)
const error = ref('')
const success = ref('')
const loading = ref(false)
const now = useNow({ interval: 1000 })
const retryUntil = ref(0)
const retryText = computed(() => {
  if (!retryUntil.value)
    return ''
  const seconds = Math.ceil((retryUntil.value - now.value.getTime()) / 1000)
  if (seconds <= 0)
    return '现在可以重试'
  return seconds >= 60 ? `${Math.ceil(seconds / 60)} 分钟后可重试` : `${seconds} 秒后可重试`
})
const needsRenewal = ref(false)
const expiredNotice = computed(() => route.query.expired === '1')
const disabledNotice = computed(() => route.query.disabled === '1')

const usernameValid = computed(() => {
  const name = username.value.trim()
  if (!name)
    return { valid: false, message: '' }
  if (name.length < 3)
    return { valid: false, message: '用户名至少3位' }
  if (name.length > 32)
    return { valid: false, message: '用户名最多32位' }
  if (!/^\w+$/.test(name))
    return { valid: false, message: '只能包含字母、数字、下划线' }
  return { valid: true, message: '' }
})

function validateForm(): boolean {
  if (!username.value.trim()) {
    error.value = '请输入用户名'
    return false
  }
  if (!usernameValid.value.valid) {
    error.value = usernameValid.value.message
    return false
  }
  if (!password.value) {
    error.value = '请输入密码'
    return false
  }
  return true
}

async function handleSubmit() {
  if (loading.value)
    return
  if (mustChangePassword.value) {
    error.value = ''
    if (newPassword.value !== confirmPassword.value) {
      error.value = '两次密码输入不一致'
      return
    }
    loading.value = true
    try {
      const result = await userStore.changePassword(password.value, newPassword.value)
      if (result.ok) {
        username.value = ''
        password.value = ''
        newPassword.value = ''
        confirmPassword.value = ''
        success.value = '密码修改成功，请重新登录'
      }
      else {
        error.value = getApiErrorMessage(result, '修改密码失败')
      }
    }
    catch (e) {
      error.value = getApiErrorMessage(e, '修改密码失败')
    }
    finally {
      loading.value = false
    }
    return
  }

  if (!validateForm())
    return

  loading.value = true
  error.value = ''
  success.value = ''
  needsRenewal.value = false
  retryUntil.value = 0

  try {
    const result = await userStore.login(username.value.trim(), password.value)
    if (result.ok) {
      if (!mustChangePassword.value)
        window.location.replace(userStore.homePath)
    }
    else if (result.errorType === 'rate_limit' || result.errorType === 'locked') {
      error.value = result.error || (result.errorType === 'locked' ? '账户已被锁定' : '请求过于频繁')
      if (Number(result.remainingMs) > 0)
        retryUntil.value = Date.now() + Number(result.remainingMs)
    }
    else if (result.errorType === 'expired') {
      error.value = result.error || '账号已到期，请使用续费码'
      needsRenewal.value = true
    }
    else {
      error.value = result.error || '登录失败'
    }
  }
  catch (e) {
    error.value = getApiErrorMessage(e, '操作异常')
  }
  finally {
    loading.value = false
  }
}

async function fetchGameVersion() {
  try {
    const res = await api.get('/api/game-version')
    if (res.data.ok)
      gameVersion.value = res.data.clientVersion
    wxGameVersion.value = res.data.wxClientVersion || ''
  }
  catch (e) {
    console.error('获取游戏版本失败:', e)
  }
}

onMounted(() => {
  fetchGameVersion()
  publicConfig.fetchConfig()
})
</script>

<template>
  <AuthLayout
    :show-scene="!mustChangePassword"
    :title="mustChangePassword ? '设置新密码' : undefined"
    :description="mustChangePassword ? '首次登录需要修改初始密码。' : undefined"
  >
    <div v-if="expiredNotice" class="message notice-message" role="status">
      <span class="i-carbon-time" />
      <div>账号已到期，请使用续费码延长有效期。</div>
    </div>
    <div v-if="disabledNotice" class="message error-message notice-message" role="alert">
      <span class="i-carbon-locked" />
      <div>账号已停用，请联系管理员。</div>
    </div>

    <form @submit.prevent="handleSubmit">
      <BaseInput
        v-if="!mustChangePassword"
        id="username"
        v-model="username"
        label="用户名"
        placeholder="请输入用户名"
        autocomplete="username"
        required
      />
      <BaseInput
        id="password"
        v-model="password"
        type="password"
        :label="mustChangePassword ? '初始密码' : '密码'"
        placeholder="请输入密码"
        autocomplete="current-password"
        required
      />
      <template v-if="mustChangePassword">
        <BaseInput id="new-password" v-model="newPassword" label="新密码" type="password" autocomplete="new-password" required />
        <BaseInput id="confirm-password" v-model="confirmPassword" label="确认新密码" type="password" autocomplete="new-password" required />
      </template>
      <div v-if="error" class="message error-message" role="alert">
        <span class="i-carbon-warning-alt" />
        <div>
          {{ error }}
          <span v-if="retryText" aria-live="off">（{{ retryText }}）</span>
          <RouterLink v-if="needsRenewal" class="underline" to="/renew">去续费</RouterLink>
        </div>
      </div>
      <div v-else-if="success && !mustChangePassword" class="message" role="status">
        <span class="i-carbon-checkmark-filled" />
        {{ success }}
      </div>
      <BaseButton type="submit" size="lg" block :loading="loading">
        {{ mustChangePassword ? '修改密码' : '登录' }}
      </BaseButton>
    </form>

    <template #links>
      <RouterLink to="/redeem">激活码注册</RouterLink>
      <RouterLink to="/renew">使用续费码</RouterLink>
    </template>
    <template #footer>
      <details class="version">
        <summary>版本信息</summary>
        <div class="version__info">
          <span>Web v{{ appVersion }}</span>
          <span v-if="gameVersion">QQ {{ gameVersion }}</span>
          <span v-if="wxGameVersion">微信 {{ wxGameVersion }}</span>
          <a v-if="!publicConfig.hideUpstreamLinks" href="https://github.com/liyangpengs/qq-farm-bot" target="_blank" rel="noopener noreferrer" class="section-link">
            <span class="i-carbon-logo-github" /> GitHub
          </a>
        </div>
      </details>
    </template>
  </AuthLayout>
</template>

<style scoped>
.version {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--ui-border);
  color: var(--ui-muted);
  font-size: 13px;
}

.version summary {
  cursor: pointer;
  line-height: 36px;
}

.version__info {
  display: grid;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
</style>
