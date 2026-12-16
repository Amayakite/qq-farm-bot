<script setup lang="ts">
import type { ButtonProps } from 'naive-ui'
import { NButton } from 'naive-ui/es/button'
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  variant?: 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'outline' | 'text'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  disabled?: boolean
  block?: boolean
  to?: string
  href?: string
  type?: 'button' | 'submit' | 'reset'
}>()

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void
}>()

const naiveSize = computed<ButtonProps['size']>(() => {
  if (props.size === 'sm')
    return 'small'
  if (props.size === 'lg')
    return 'large'
  return 'medium'
})

const naiveType = computed<ButtonProps['type']>(() => {
  if (props.variant === 'danger')
    return 'error'
  if (props.variant === 'success')
    return 'success'
  if (!props.variant || props.variant === 'primary')
    return 'primary'
  return 'default'
})

function handleClick(event: MouseEvent) {
  if (props.disabled || props.loading) {
    event.preventDefault()
    return
  }
  emit('click', event)
}

function handleRouterClick(event: MouseEvent, navigate: (event?: MouseEvent) => void) {
  handleClick(event)
  if (!event.defaultPrevented)
    navigate(event)
}
</script>

<template>
  <NButton
    v-if="!to"
    v-bind="$attrs"
    class="base-button"
    :tag="href ? 'a' : 'button'"
    :href="disabled || loading ? undefined : href"
    :attr-type="type || 'button'"
    :type="naiveType"
    :size="naiveSize"
    :loading="loading"
    :disabled="disabled"
    :block="block"
    :secondary="variant === 'secondary'"
    :quaternary="variant === 'ghost'"
    :ghost="variant === 'outline'"
    :text="variant === 'text'"
    @click="handleClick"
  >
    <template v-if="$slots.icon" #icon>
      <slot name="icon" />
    </template>
    <slot />
  </NButton>
  <RouterLink v-else v-slot="{ href: routerHref, navigate }" :to="to" custom>
    <NButton
      v-bind="$attrs"
      class="base-button"
      tag="a"
      :href="disabled || loading ? undefined : routerHref"
      :type="naiveType"
      :size="naiveSize"
      :loading="loading"
      :disabled="disabled"
      :block="block"
      :secondary="variant === 'secondary'"
      :quaternary="variant === 'ghost'"
      :ghost="variant === 'outline'"
      :text="variant === 'text'"
      @click="handleRouterClick($event, navigate)"
    >
      <template v-if="$slots.icon" #icon>
        <slot name="icon" />
      </template>
      <slot />
    </NButton>
  </RouterLink>
</template>
