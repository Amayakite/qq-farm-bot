import type { InjectionKey } from 'vue'
import type { Account } from '@/stores/account'
import { inject, provide, ref, shallowRef, watch } from 'vue'

/** 同一布局只挂载一套扫码弹窗，切换页面或从不同入口重登不会覆盖正在进行的扫码。 */
export function createAccountDialogs(currentId: () => string, currentUserId: () => string | undefined) {
  const editorOpen = ref(false)
  const pickerOpen = ref(false)
  const editing = shallowRef<Account | null>(null)
  const remark = shallowRef<Account | null>(null)

  function editAccount(account: Account | null = null) {
    if (editorOpen.value || remark.value)
      return
    editing.value = account ? { ...account } : null
    pickerOpen.value = false
    editorOpen.value = true
  }

  function closeEditor() {
    editorOpen.value = false
    editing.value = null
  }

  function pickAccount() {
    if (!editorOpen.value && !remark.value)
      pickerOpen.value = true
  }

  function editRemark(account: Account) {
    if (editorOpen.value || remark.value)
      return
    pickerOpen.value = false
    remark.value = account
  }

  // 其他标签页切换游戏账号或面板用户时，关闭编辑器并由 AccountModal 清理旧扫码任务。
  watch([currentId, currentUserId], () => {
    closeEditor()
    pickerOpen.value = false
    remark.value = null
  }, { flush: 'sync' })

  return { editorOpen, pickerOpen, editing, remark, editAccount, closeEditor, pickAccount, editRemark }
}

const dialogsKey: InjectionKey<ReturnType<typeof createAccountDialogs>> = Symbol('game-account-dialogs')

export function provideAccountDialogs(currentId: () => string, currentUserId: () => string | undefined) {
  provide(dialogsKey, createAccountDialogs(currentId, currentUserId))
}

export function useAccountDialogs() {
  const dialogs = inject(dialogsKey)
  if (!dialogs)
    throw new Error('账号弹窗必须在面板布局中使用')
  return dialogs
}
