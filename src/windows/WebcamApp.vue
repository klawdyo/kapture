<!-- Janela da webcam: círculo limpo com borda branca fina, arrastável em toda área e zoom no scroll. -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive } from 'vue'
import { useWebcam } from '../composables/useWebcam'
import Box from '../ui/Box.vue'
import Video from '../ui/Video.vue'

const w = reactive(useWebcam())
onMounted(w.init)
onBeforeUnmount(w.dispose)
</script>

<template>
  <Box class="cam" data-tauri-drag-region @wheel.prevent="w.zoom($event.deltaY)">
    <Box class="ring" data-tauri-drag-region>
      <Video class="vid" :src="w.stream" mirror />
      <Box v-if="w.err" class="err" data-tauri-drag-region>{{ w.err }}</Box>
    </Box>
  </Box>
</template>

<style scoped>
/* Folga transparente de 14 px para a sombra dissipar inteira sem corte reto na borda da janela. */
.cam {
  box-sizing: border-box; width: 100vw; height: 100vh; padding: 14px; cursor: grab;
}
.cam:active { cursor: grabbing; }
.ring {
  position: relative; box-sizing: border-box; width: 100%; height: 100%;
  border-radius: 50%; overflow: hidden; border: 2px solid rgba(255, 255, 255, 0.9);
  background: #1a2130; box-shadow: 0 2px 9px rgba(0, 0, 0, 0.36);
  isolation: isolate;
}
/* clip-path direto no vídeo impede a camada GPU do WebView2 de vazar quadrado no zoom/resize;
   pointer-events: none garante que clicar em qualquer ponto do vídeo arraste a janela. */
.vid {
  width: 100%; height: 100%; pointer-events: none;
  border-radius: 50%; clip-path: circle(50% at 50% 50%);
}
.err {
  position: absolute; inset: 12px; display: grid; place-items: center;
  color: var(--mut); text-align: center; padding: 8px; font-size: 12px;
}
</style>
