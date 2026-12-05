<!-- Painel da barra de ferramentas. Sem lógica: tudo vem de useToolbar (FSM). -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive } from 'vue'
import DevSelect from '../components/DevSelect.vue'
import RecBtn from '../components/RecBtn.vue'
import TitleBar from '../components/TitleBar.vue'
import UpdateStatus from '../components/UpdateStatus.vue'
import VuMeter from '../components/VuMeter.vue'
import { useToolbar } from '../composables/useToolbar'
import { useUpdate } from '../composables/useUpdate'
import logo from '../assets/logo.png'
import { FPS } from '../domain/cfg'
import Box from '../ui/Box.vue'
import Btn from '../ui/Btn.vue'
import Input from '../ui/Input.vue'
import Select from '../ui/Select.vue'

const t = reactive(useToolbar())
const u = reactive(useUpdate())
// Ao abrir a janela: inicia a barra e o ciclo de atualização (uma única vez).
onMounted(() => {
  void t.init()
  void u.init()
})
onBeforeUnmount(() => {
  t.dispose()
  u.dispose()
})
</script>

<template>
  <Box class="bar" :class="{ pill: t.view === 'pill' }" data-tauri-drag-region>
    <Transition name="view" mode="out-in">
      <!-- Pílula compacta durante a gravação e salvamento -->
      <Box v-if="t.view === 'pill'" key="pill" class="pill-in" data-tauri-drag-region>
        <Box class="dot" :class="{ off: t.paused || t.saving }" data-tauri-drag-region />
        <Box tag="span" class="clock" data-tauri-drag-region>{{ t.saving ? 'Salvando…' : t.clock }}</Box>
        <Box v-if="t.err" tag="span" class="err" :title="t.err" data-tauri-drag-region>{{ t.err }}</Box>
        <RecBtn :rec="true" :disabled="t.saving" @click="t.toggle()" />
      </Box>

      <!-- Demais telas: cada estado da FSM tem animação de entrada/saída e tamanho próprio -->
      <Box v-else :key="t.view" class="shell" data-tauri-drag-region>
        <TitleBar @min="t.minimize()" @close="t.close()">
          <Box v-if="t.err" tag="span" class="err" :title="t.err" data-tauri-drag-region>{{ t.err }}</Box>
          <template #end>
            <UpdateStatus v-if="t.view === 'home'" :phase="u.phase" :text="u.text" :upd="u.upd" :cur="u.cur" :open="u.open" @apply="u.apply()" @toggle="u.toggle()" @download="u.download()" @later="u.later()" />
          </template>
        </TitleBar>

        <!-- Contagem regressiva antes de iniciar -->
        <Box v-if="t.view === 'countdown'" class="step cd-box" data-tauri-drag-region>
          <Box tag="span" class="cd" data-tauri-drag-region>Gravando em {{ t.countdown }}…</Box>
          <Btn class="chip" title="Cancelar contagem" @click="t.cancelPick()">Cancelar</Btn>
        </Box>

        <!-- Menu de configurações (substitui a barra, sem rodapé) -->
        <Box v-else-if="t.view === 'cfg'" class="step" data-tauri-drag-region>
          <Box class="hd" data-tauri-drag-region>
            <Box tag="span" class="ttl" data-tauri-drag-region>Configurações</Box>
            <Btn class="chip" title="Voltar" @click="t.back()">Voltar</Btn>
          </Box>
          <Box class="menu">
            <Box class="mrow">
              <Box tag="span" class="mlb">Áudio do sistema</Box>
              <Btn class="chip" icon="sys" :size="16" :on="t.sys" title="Áudio do sistema" @click="t.toggleSys()">{{ t.sys ? 'Ligado' : 'Desligado' }}</Btn>
            </Box>
            <Box class="mrow">
              <Box tag="span" class="mlb">Quadros por segundo</Box>
              <Select v-model="t.fps" class="fps" :options="FPS" title="Quadros por segundo" />
            </Box>
            <Box class="mrow">
              <Box tag="span" class="mlb">Contagem regressiva (3s)</Box>
              <Btn class="chip" :on="t.delay" title="Contagem de 3 segundos antes de gravar" @click="t.toggleDelay()">{{ t.delay ? 'Ligada' : 'Desligada' }}</Btn>
            </Box>
            <Box class="mrow">
              <Box tag="span" class="mlb">Ocultar barra ao gravar</Box>
              <Btn class="chip" :on="t.shield" title="Ocultar barra ao gravar (também oculta de prints)" @click="t.toggleShield()">{{ t.shield ? 'Ligado' : 'Desligado' }}</Btn>
            </Box>
            <Box class="mrow">
              <Box tag="span" class="mlb">Logs de diagnóstico</Box>
              <Btn class="chip" title="Abrir pasta de logs" @click="t.openLogs()">Abrir logs</Btn>
            </Box>
          </Box>
        </Box>

        <!-- Preparação da gravação: tipo selecionado + miniaturas de telas/janelas + dispositivos -->
        <Box v-else-if="t.view === 'pick'" class="step" data-tauri-drag-region>
          <Box class="hd" data-tauri-drag-region>
            <Box tag="span" class="ttl" data-tauri-drag-region>Preparar gravação</Box>
            <Box class="hacts">
              <Btn v-if="t.mode !== 'area'" class="chip" title="Atualizar miniaturas" @click="t.refreshTargets()">Atualizar</Btn>
              <Btn class="chip" title="Voltar" @click="t.back()">Voltar</Btn>
            </Box>
          </Box>
          <Box class="modes">
            <Btn class="mcard" col icon="screen" :size="24" :on="t.mode === 'screen'" title="Gravar uma tela inteira" @click="t.chooseMode('screen')">Tela</Btn>
            <Btn class="mcard" col icon="window" :size="24" :on="t.mode === 'window'" title="Gravar uma janela específica" @click="t.chooseMode('window')">Janela</Btn>
            <Btn class="mcard" col icon="area" :size="24" :on="t.mode === 'area'" title="Selecionar uma área da tela" @click="t.chooseMode('area')">Área</Btn>
          </Box>
          <Box v-if="t.mode !== 'area' && t.opts.length" class="tgrid">
            <Btn
              v-for="o in t.opts"
              :key="o.value"
              class="tcard"
              col
              :on="t.tid === o.value"
              @click="t.selectTarget(o.value)"
            >
              <Box class="tframe">
                <img v-if="o.thumb" :src="o.thumb" class="timg" :alt="o.label" draggable="false" />
                <Box v-else class="tph">{{ t.mode === 'screen' ? 'Tela' : 'Janela' }}</Box>
              </Box>
              <Box tag="span" class="tlabel" :title="o.label">{{ o.label }}</Box>
            </Btn>
          </Box>
          <Box v-else-if="t.mode !== 'area'" class="empty">Nenhuma janela disponível para captura.</Box>
          <Box v-else class="empty">Clique em Área ou Continuar para selecionar a região na tela.</Box>
          <Box class="pick-opts">
            <DevSelect :model-value="t.cam" :devs="t.devs.cams" icon="cam" label="Câmera" none="Sem câmera" @update:model-value="t.setCam" />
            <DevSelect :model-value="t.mic" :devs="t.devs.mics" icon="mic" label="Microfone" none="Sem microfone" @update:model-value="t.setMic">
              <VuMeter :value="t.lvl" />
            </DevSelect>
            <Btn class="chip sys-btn" icon="sys" :size="16" :on="t.sys" title="Áudio do sistema" @click="t.toggleSys()">Som</Btn>
            <Btn class="go-btn" :disabled="t.mode !== 'area' && !t.tid" title="Iniciar gravação" @click="t.start()">Continuar</Btn>
          </Box>
        </Box>

        <!-- Tela de detalhes do vídeo salvo (pós-gravação) -->
        <Box v-else-if="t.view === 'done' && t.doneInfo" class="step" data-tauri-drag-region>
          <Box class="hd" data-tauri-drag-region>
            <Box tag="span" class="ttl" data-tauri-drag-region>Gravação salva</Box>
            <Btn class="chip" title="Voltar ao início" @click="t.back()">Voltar ao início</Btn>
          </Box>
          <Box class="done-body">
            <Box class="dthumb">
              <img v-if="t.doneInfo.thumb" :src="t.doneInfo.thumb" class="timg" alt="Miniatura da gravação" draggable="false" />
              <Box v-else class="tph">MP4</Box>
            </Box>
            <Box class="dmeta">
              <Box class="meta-row">
                <Box tag="span" class="mbadge">{{ t.doneInfo.ext }}</Box>
                <Box tag="span" class="mbadge">{{ t.doneInfo.durText }}</Box>
                <Box tag="span" class="mbadge">{{ t.doneInfo.sizeText }}</Box>
              </Box>
              <Box class="ren-row">
                <Input v-model="t.draftName" label="Nome do arquivo" placeholder="Nome do vídeo" @submit="t.rename()" />
                <Box tag="span" class="ext-lb">.{{ t.doneInfo.ext.toLowerCase() }}</Box>
                <Btn class="chip" title="Salvar novo nome" @click="t.rename()">Renomear</Btn>
              </Box>
            </Box>
          </Box>
          <Box class="done-acts">
            <Btn class="chip" title="Gravar novamente" @click="t.recordAgain()">Gravar de novo</Btn>
            <Btn class="chip" title="Abrir pasta do vídeo" @click="t.openSaved(true)">Abrir pasta</Btn>
            <Btn class="go-btn" title="Abrir vídeo" @click="t.openSaved(false)">Abrir vídeo</Btn>
          </Box>
        </Box>

        <!-- Tela inicial (repouso) -->
        <Box v-else class="row" data-tauri-drag-region>
          <img :src="logo" class="logo" width="46" height="46" alt="kapture" draggable="false" data-tauri-drag-region />
          <Box class="sep" data-tauri-drag-region />
          <DevSelect :model-value="t.cam" :devs="t.devs.cams" icon="cam" label="Câmera" none="Sem câmera" @update:model-value="t.setCam" />
          <DevSelect :model-value="t.mic" :devs="t.devs.mics" icon="mic" label="Microfone" none="Sem microfone" @update:model-value="t.setMic">
            <VuMeter :value="t.lvl" />
          </DevSelect>
          <Box class="sep" data-tauri-drag-region />
          <RecBtn :rec="false" @click="t.openPick()" />
          <Btn class="gear" round icon="gear" title="Configurações" @click="t.toggleCfg()" />
        </Box>
      </Box>
    </Transition>
  </Box>
</template>

<style scoped>
/* Painel ocupa a janela inteira. A janela é transparente e sem sombra nem efeito do sistema
   (o DWM desenharia uma borda preta de canto reto em volta): o arredondamento, a borda fina
   e o fundo semi-opaco vêm só do CSS. */
.bar {
  position: relative; box-sizing: border-box; width: 100%; height: 100%; display: flex; flex-direction: column;
  border-radius: 10px; background: var(--bg); border: 1px solid var(--bd); overflow: hidden;
  backdrop-filter: blur(18px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
  transition: border-radius 0.2s ease, opacity 0.15s ease;
}
.shell { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }
.pill-in { display: flex; align-items: center; gap: 8px; width: 100%; height: 100%; box-sizing: border-box; padding: 0 7px 0 16px; }
/* Animação suave de entrada/saída entre os estados da máquina de estados. */
.view-enter-active, .view-leave-active { transition: opacity 0.16s ease, transform 0.16s ease; }
.view-enter-from { opacity: 0; transform: translateY(6px) scale(0.985); }
.view-leave-to { opacity: 0; transform: translateY(-4px) scale(0.99); }
.row { display: flex; align-items: center; gap: 9px; padding: 4px 14px 10px 12px; flex: 1; min-height: 0; }
.gear { color: var(--fg); }
.logo { flex: none; width: 46px; height: 46px; }
.sep { flex: none; width: 1px; height: 56px; background: rgba(255, 255, 255, 0.14); }
/* Telas internas (menu de configurações, preparação, detalhes do vídeo salvo e contagem). */
.step { display: flex; flex-direction: column; gap: 10px; padding: 6px 14px 12px; flex: 1; min-height: 0; }
.hd { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex: none; }
.hacts { display: flex; align-items: center; gap: 6px; }
.ttl { font-size: 13.5px; font-weight: 600; color: var(--fg); }
.chip { height: 28px; padding: 0 10px; border: 1px solid rgba(255, 255, 255, 0.12); background: var(--fld); color: var(--fg); font-size: 12px; }
.chip.on { background: var(--sel-bg); border-color: var(--sel-bd); color: #fff; }
/* Menu de configurações em lista vertical. */
.menu { display: flex; flex-direction: column; gap: 8px; }
.mrow { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; }
.mlb { font-size: 13px; color: var(--fg); }
.fps { width: 104px; }
/* Cards grandes de seleção de modo (Tela / Janela / Área) com ícones nítidos e destaque de seleção. */
.modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; flex: none; }
.mcard {
  padding: 10px 8px; border: 1px solid rgba(255, 255, 255, 0.14); background: var(--fld);
  color: var(--mut); font-size: 13px; font-weight: 500;
}
.mcard:hover { background: rgba(255, 255, 255, 0.14); border-color: rgba(255, 255, 255, 0.28); color: var(--fg); }
.mcard.on { background: var(--sel-bg); border-color: var(--sel-bd); color: #fff; font-weight: 600; }
/* Grade de miniaturas de telas e janelas (3 colunas). */
.tgrid {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
  overflow-y: auto; flex: 1; min-height: 0; align-content: start;
}
.tcard {
  width: 100%; padding: 6px; gap: 5px; border: 1px solid rgba(255, 255, 255, 0.1);
  background: var(--fld); color: var(--fg); align-items: stretch;
}
.tcard:hover { background: rgba(255, 255, 255, 0.13); border-color: rgba(255, 255, 255, 0.25); }
.tcard.on { background: var(--sel-bg); border-color: var(--sel-bd); color: #fff; }
.tframe {
  width: 100%; aspect-ratio: 16 / 9; border-radius: 5px; overflow: hidden;
  background: rgba(15, 23, 42, 0.8); display: grid; place-items: center;
}
.timg { width: 100%; height: 100%; object-fit: cover; display: block; }
.tph { font-size: 11px; color: var(--mut); }
.tlabel { font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; }
.empty { flex: 1; display: grid; place-items: center; color: var(--mut); font-size: 12.5px; }
.pick-opts { display: flex; align-items: flex-end; gap: 8px; flex: none; }
.sys-btn { flex: none; height: 32px; }
.go-btn { flex: none; height: 32px; padding: 0 16px; background: var(--red); border: 1px solid var(--red); color: #fff; font-weight: 600; }
.go-btn:hover:not(:disabled) { background: var(--red2); }
/* Tela de detalhes pós-gravação. */
.done-body { display: flex; gap: 12px; align-items: center; flex: 1; min-height: 0; }
.dthumb {
  flex: none; width: 148px; aspect-ratio: 16 / 9; border-radius: 7px; overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(15, 23, 42, 0.8);
  display: grid; place-items: center;
}
.dmeta { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.meta-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mbadge {
  padding: 2px 8px; border-radius: 6px; background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.1); color: var(--fg); font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.ren-row { display: flex; align-items: center; gap: 6px; }
.ext-lb { color: var(--mut); font-size: 12px; flex: none; }
.done-acts { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex: none; }
/* Contagem regressiva. */
.cd-box { flex-direction: row; align-items: center; justify-content: space-between; }
.cd { font-weight: 600; font-size: 14px; color: var(--fg); }
/* Pílula justa ao conteúdo; semitransparente em repouso para não atrapalhar o que há embaixo. */
.pill { border-radius: 24px; background: rgba(26, 33, 48, 0.96); opacity: 0.72; }
.pill:hover, .pill:focus-within { opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  .bar, .view-enter-active, .view-leave-active { transition: none; }
  .dot { animation: none; }
}
.dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: var(--red); animation: blink 1.2s infinite; }
.dot.off { animation: none; background: var(--mut); }
.clock { flex: none; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 16px; }
.pill :deep(.stop-ring) { margin-left: auto; }
.pill .err { flex: 1; min-width: 0; }
.err { color: #fca5a5; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; }
@keyframes blink { 50% { opacity: 0.3; } }
</style>
