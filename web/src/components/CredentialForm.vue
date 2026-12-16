<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import AuthLayout from '@/layouts/AuthLayout.vue'
import { usePublicConfigStore } from '@/stores/public-config'
import { useUserStore } from '@/stores/user'

const props = defineProps<{
  mode: 'redeem' | 'renew'
}>()

const userStore = useUserStore()
const publicConfig = usePublicConfigStore()
const route = useRoute()

const code = ref('')
const username = ref('')
const password = ref('')
const confirmPassword = ref('')
const loading = ref(false)
const error = ref('')
const success = ref('')
const expiredNotice = computed(() => route.query.expired === '1')

const subtitle = computed(() => props.mode === 'redeem'
  ? '有效期从激活成功时开始。请记好用户名和密码。'
  : '请填写原账号和密码，续费后可直接进入面板。')
const submitText = computed(() => props.mode === 'redeem' ? '激活并登录' : '续费并登录')

function validate(): boolean {
  if (!code.value.trim()) {
    error.value = props.mode === 'redeem' ? '请输入激活码' : '请输入续费码'
    return false
  }
  if (!username.value.trim()) {
    error.value = '请输入用户名'
    return false
  }
  if (username.value.trim().length < 3) {
    error.value = '用户名至少 3 位'
    return false
  }
  if (!/^\w+$/.test(username.value.trim())) {
    error.value = '用户名只能包含字母、数字和下划线'
    return false
  }
  if (!password.value) {
    error.value = '请输入密码'
    return false
  }
  if (props.mode === 'redeem') {
    if (password.value.length < 6) {
      error.value = '密码至少 6 位'
      return false
    }
    if (!/[A-Z]/i.test(password.value) || !/\d/.test(password.value)) {
      error.value = '密码需同时包含字母和数字'
      return false
    }
    if (password.value !== confirmPassword.value) {
      error.value = '两次输入的密码不一致'
      return false
    }
  }
  return true
}

async function handleSubmit() {
  if (loading.value || success.value || !validate())
    return
  loading.value = true
  error.value = ''
  success.value = ''
  const action = props.mode === 'redeem'
    ? userStore.redeem(code.value.trim(), username.value.trim(), password.value)
    : userStore.renew(code.value.trim(), username.value.trim(), password.value)
  const result = await action
  loading.value = false
  if (!result.ok) {
    error.value = result.error || (props.mode === 'redeem' ? '激活失败' : '续费失败')
    return
  }
  success.value = props.mode === 'redeem' ? '激活成功，正在进入面板…' : '续费成功，正在进入面板…'
  setTimeout(() => {
    window.location.href = userStore.homePath
  }, 600)
}

onMounted(() => {
  publicConfig.fetchConfig()
})
</script>

<template>
  <AuthLayout :title="mode === 'redeem' ? '激活码注册' : '账号续费'" :description="subtitle">
    <div v-if="expiredNotice && mode === 'renew'" class="message notice-message" role="status">
      当前账号已到期，续费后会立即恢复访问。
    </div>
    <form @submit.prevent="handleSubmit">
      <BaseInput
        v-model="code"
        :label="mode === 'redeem' ? '激活码' : '续费码'"
        type="text"
        :placeholder="mode === 'redeem' ? 'QF-XXXX-XXXX-XXXX-XXXX' : '请输入续费码'"
        autocomplete="off"
        required
      />
      <BaseInput
        v-model="username"
        label="用户名"
        type="text"
        placeholder="3-32 位字母、数字或下划线"
        autocomplete="username"
        required
      />
      <BaseInput
        v-model="password"
        label="密码"
        type="password"
        :placeholder="mode === 'redeem' ? '至少 6 位，需包含字母和数字' : '当前登录密码'"
        :autocomplete="mode === 'redeem' ? 'new-password' : 'current-password'"
        required
      />
      <BaseInput
        v-if="mode === 'redeem'"
        v-model="confirmPassword"
        label="确认密码"
        type="password"
        placeholder="再次输入密码"
        autocomplete="new-password"
        required
      />

      <div v-if="error" class="message error-message" role="alert">
        <span class="i-carbon-warning-alt" />
        <div>{{ error }}</div>
      </div>
      <div v-if="success" class="message success-message" role="status">
        <span class="i-carbon-checkmark-filled" />
        {{ success }}
      </div>

      <BaseButton type="submit" size="lg" block :loading="loading" :disabled="!!success">
        {{ submitText }}
      </BaseButton>
    </form>

    <template #links>
      <RouterLink to="/login">返回登录</RouterLink>
      <RouterLink v-if="mode === 'redeem'" to="/renew">使用续费码</RouterLink>
      <RouterLink v-else to="/redeem">激活码注册</RouterLink>
    </template>
  </AuthLayout>
</template>
