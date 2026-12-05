<!-- Campo de texto genérico (v-model) para telas sem usar <input> cru fora de src/ui/. -->
<script setup lang="ts">
defineProps<{ modelValue: string; label?: string; placeholder?: string }>()
const emit = defineEmits<{ 'update:modelValue': [v: string]; submit: [] }>()
</script>

<template>
  <input
    class="inp"
    type="text"
    :value="modelValue"
    :aria-label="label"
    :placeholder="placeholder"
    @input="emit('update:modelValue', ($event.target as HTMLInputElement).value)"
    @keydown.enter="emit('submit')"
  />
</template>

<style scoped>
.inp {
  flex: 1 1 0; min-width: 0; height: 30px; padding: 0 9px; border-radius: 7px;
  border: 1px solid rgba(255, 255, 255, 0.16); background: var(--fld); color: var(--fg);
  font: inherit; font-size: 12.5px; outline: none;
}
.inp:focus { border-color: rgba(255, 255, 255, 0.45); background: rgba(255, 255, 255, 0.12); }
</style>
