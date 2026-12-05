// Lógica da janela da webcam: abre o stream, mantém o quadro 1:1 e permite zoom pela roda do mouse.
import { shallowRef, ref } from 'vue'
import { detail } from '../domain/err'
import { fit, zoomCam } from '../domain/size'
import { ports } from '../ports'
import type { Off } from '../ports/types'

export function useWebcam() {
  const { backend: b, media } = ports()
  const stream = shallowRef<MediaStream | null>(null)
  const err = ref('')
  const side = ref(window.innerWidth || 240)
  let off: Off = () => {}

  async function init(): Promise<void> {
    // O deviceId da câmera vem na URL da janela: webcam.html?dev=<id>
    const dev = new URLSearchParams(location.search).get('dev') ?? undefined
    try {
      stream.value = await media.openCam(dev)
    } catch (e) {
      err.value = 'Não foi possível abrir a câmera'
      // A causa real (ex.: NotAllowedError) só aparece no log.
      b.logUi('error', `[webcam] getUserMedia falhou (dev=${dev ?? 'padrão'}): ${detail(e)}`).catch(() => {})
    }
    off = await b.onResize((w, h) => {
      const dpr = window.devicePixelRatio || 1
      side.value = Math.round(Math.max(w, h) / dpr)
      const s = fit(w, h)
      if (s !== null) void b.fitSquare(s)
    })
  }

  /** Aumenta ou diminui o tamanho da webcam pela roda do mouse (inclusive gravando). */
  function zoom(deltaY: number): void {
    const next = zoomCam(side.value, deltaY)
    if (next === side.value) return
    side.value = next
    const dpr = window.devicePixelRatio || 1
    void b.fitSquare(Math.round(next * dpr))
  }

  /** Libera a câmera e a assinatura de redimensionamento. */
  function dispose(): void {
    stream.value?.getTracks().forEach((t) => t.stop())
    stream.value = null
    off()
  }

  return { stream, err, side, init, zoom, dispose }
}
