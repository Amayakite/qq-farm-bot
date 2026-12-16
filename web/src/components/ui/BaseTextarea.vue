<script setup lang="ts">
import { NInput } from 'naive-ui/es/input'
import { useAttrs, useId } from 'vue'

defineOptions({ inheritAttrs: false })

defineProps<{
  id?: string
  placeholder?: string
  label?: string
  disabled?: boolean
  rows?: number
}>()

const attrs = useAttrs()
const generatedId = useId()
const model = defineModel<string>()
</script>

<template>
  <div class="base-field">
    <label v-if="label" class="base-field__label" :for="id || generatedId">
      {{ label }}
    </label>
    <NInput
      v-model:value="model"
      v-bind="attrs"
      :input-props="{ id: id || (label ? generatedId : undefined) }"
      type="textarea"
      :rows="rows || 3"
      :placeholder="placeholder"
      :disabled="disabled"
    />
  </div>
</template>
