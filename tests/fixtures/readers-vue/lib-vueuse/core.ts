import { getCurrentScope, onScopeDispose, readonly, ref, shallowRef, toValue, unref, watch } from 'vue'
import type { MaybeRef, MaybeRefOrGetter, Ref } from 'vue'

export interface UseCounterOptions { min?: number; max?: number }

export function tryOnScopeDispose(fn: () => void) {
  if (getCurrentScope()) {
    onScopeDispose(fn)
    return true
  }
  return false
}

export function useCounter(initialValue: MaybeRef<number> = 0, options: UseCounterOptions = {}) {
  let _initialValue = unref(initialValue)
  const count = shallowRef(initialValue)
  const { max = Number.POSITIVE_INFINITY, min = Number.NEGATIVE_INFINITY } = options
  const inc = (delta = 1) => { count.value = Math.max(Math.min(max, (count.value as number) + delta), min) }
  const dec = (delta = 1) => { count.value = Math.min(Math.max(min, (count.value as number) - delta), max) }
  const get = () => count.value
  const set = (val: number) => { count.value = Math.max(min, Math.min(max, val)) }
  const reset = (val = _initialValue) => {
    _initialValue = val
    set(val)
  }
  return { count: readonly(count), inc, dec, get, set, reset }
}

export function useToggle(initialValue = false): [Ref<boolean>, (value?: boolean) => boolean] {
  const _value = ref(initialValue)
  function toggle(value?: boolean) {
    if (arguments.length) {
      _value.value = value!
      return _value.value
    }
    _value.value = !_value.value
    return _value.value
  }
  return [_value, toggle]
}

export function useDebounced<T>(value: Ref<T>, ms = 200) {
  const debounced = ref(value.value) as Ref<T>
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(value, () => {
    clearTimeout(timer)
    timer = setTimeout(() => { debounced.value = value.value }, ms)
  })
  return debounced
}

export function useEventListener(target: MaybeRefOrGetter<EventTarget | null | undefined>, event: string, handler: (e: Event) => void) {
  const stop = watch(
    () => toValue(target),
    (el, _, onCleanup) => {
      if (!el) return
      el.addEventListener(event, handler)
      onCleanup(() => el.removeEventListener(event, handler))
    },
    { immediate: true, flush: 'post' },
  )
  return stop
}

export function useLocalStorage(key: string, initial: string) {
  const data = ref(localStorage.getItem(key) ?? initial)
  watch(data, (next) => { localStorage.setItem(key, next) })
  return data
}

export function useInterval(ms = 1000) {
  const counter = ref(0)
  const isActive = ref(false)
  let timer: number | null = null
  function clean() {
    if (timer) {
      window.clearInterval(timer)
      timer = null
    }
  }
  function pause() {
    isActive.value = false
    clean()
  }
  function resume() {
    if (ms <= 0) return
    isActive.value = true
    clean()
    timer = window.setInterval(() => { counter.value++ }, ms)
  }
  resume()
  tryOnScopeDispose(pause)
  return { counter, isActive: readonly(isActive), pause, resume }
}
