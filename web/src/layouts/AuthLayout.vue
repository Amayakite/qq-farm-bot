<script setup lang="ts">
import FarmScene from '@/components/ui/FarmScene.vue'
import { usePublicConfigStore } from '@/stores/public-config'

defineProps<{ title?: string, description?: string, showScene?: boolean }>()
const config = usePublicConfigStore()
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <FarmScene v-if="showScene" />
      <div class="auth-body">
        <header>
          <span v-if="title" class="auth-brand">{{ config.siteName }}</span>
          <h1>{{ title || config.siteName }}</h1>
          <p v-if="description">{{ description }}</p>
        </header>
        <slot />
        <nav class="auth-links" aria-label="账号服务"><slot name="links" /></nav>
        <slot name="footer" />
      </div>
    </section>
  </main>
</template>

<style scoped>
.auth-page {
  display: flex;
  align-items: flex-start;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  padding: max(28px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(28px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  background: var(--ui-bg);
  color: var(--ui-ink);
}

.auth-card {
  width: min(420px, 100%);
  margin: auto;
  overflow: hidden;
  border-radius: 24px;
  background: var(--ui-surface);
  box-shadow: var(--ui-shadow-md);
}

.auth-body {
  padding: 26px clamp(22px, 5vw, 36px) 20px;
}

.auth-brand {
  display: block;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--ui-muted);
  overflow-wrap: anywhere;
}

h1 {
  font-weight: var(--fw-700);
  font-size: clamp(22px, 5vw, 25px);
  line-height: 1.35;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

header p {
  margin-top: 6px;
  color: var(--ui-muted);
  font-size: 14px;
  line-height: 1.55;
}

.auth-body :deep(form) {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin-top: 22px;
}

.auth-body :deep(.base-field__label) {
  font-size: 14px;
}

.auth-body :deep(.n-input) {
  --n-height: 46px !important;
  --n-font-size: 16px !important;
}

.auth-body :deep(.base-button) {
  margin-top: 5px;
}

.auth-links {
  display: flex;
  gap: 8px;
  margin-top: 10px;
  justify-content: space-between;
  flex-wrap: wrap;
}

.auth-links :deep(a) {
  display: flex;
  align-items: center;
  min-height: 44px;
  color: var(--ui-primary);
  font-size: 14px;
  text-decoration: none;
}

.auth-links :deep(a:hover) {
  text-decoration: underline;
}

.auth-body :deep(.message) {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
  line-height: 1.55;
}

.auth-body :deep(.message > [class^='i-']) {
  flex: none;
  margin-top: 3px;
}

.auth-body :deep(.error-message) {
  background: var(--ui-danger-soft);
  color: var(--ui-danger);
}

.auth-body :deep(.notice-message) {
  margin-top: 16px;
}

@media (max-height: 650px) {
  .auth-card :deep(.farm-scene) {
    display: none;
  }
}
</style>
