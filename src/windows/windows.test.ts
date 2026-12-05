// Testes das telas (montadas com portas FAKE) e dos arquivos de entrada.
import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBackend, FakeMedia, FakeUpdates } from '../ports/fake'
import { setPorts } from '../ports'
import RegionSelector from './RegionSelector.vue'
import ToolbarApp from './ToolbarApp.vue'
import WebcamApp from './WebcamApp.vue'

let b: FakeBackend
let m: FakeMedia

beforeEach(() => {
  b = new FakeBackend()
  m = new FakeMedia()
  b.tg = {
    monitors: [{ id: 1, name: 'Tela 1', w: 1920, h: 1080, x: 0, y: 0, primary: true, thumb: 'data:image/bmp;base64,AA==' }],
    wins: [],
  }
  b.dv = { cams: [{ id: 'c1', name: 'Cam' }], mics: [{ id: 'm1', name: 'Mic' }] }
  setPorts({ backend: b, media: m, updates: new FakeUpdates() })
})

describe('ToolbarApp', () => {
  it('fluxo completo: menu de configurações, escolha de modo/alvo, gravar e parar', async () => {
    const w = mount(ToolbarApp)
    await flushPromises()
    // abre o menu de configurações (substitui a barra, sem rodapé)
    await w.find('button[title="Configurações"]').trigger('click')
    await flushPromises()
    expect(b.calls.find((c) => c[0] === 'fitBar')![1]).toEqual({ w: 420, h: 292 })
    expect(w.find('button[title="Gravar"]').exists()).toBe(false)
    await w.find('button[title="Áudio do sistema"]').trigger('click')
    await w.find('button[title*="Contagem"]').trigger('click') // desliga contagem de 3s para gravar direto
    const logs = w.find('button[title="Abrir pasta de logs"]')
    expect(logs.text()).toBe('Abrir logs')
    await logs.trigger('click')
    expect(b.calls.some((c) => c[0] === 'openLogs')).toBe(true)
    await w.find('select[aria-label="Quadros por segundo"]').setValue('60')
    await w.find('button[title*="Ocultar barra"]').trigger('click')
    expect(b.calls).toContainEqual(['setShield', false])
    // volta à tela inicial
    await w.find('button[title="Voltar"]').trigger('click')
    await flushPromises()
    // câmera e mic na tela inicial
    await w.find('select[aria-label="Sem câmera"]').setValue('c1')
    await w.find('select[aria-label="Sem microfone"]').setValue('m1')
    b.emit('mic', 0.9)
    // clica em Gravar: oculta a tela inicial e mostra preparação (Tela/Janela/Área + miniaturas + dispositivos)
    await w.find('button[title="Gravar"]').trigger('click')
    await flushPromises()
    expect(w.find('button[title="Gravar"]').exists()).toBe(false)
    expect(w.findAll('.mcard').length).toBe(3)
    expect(w.find('.mcard.on').text()).toBe('Tela')
    expect(w.find('.timg').exists()).toBe(true)
    // ajusta áudio do sistema e dispositivos na tela de preparação
    await w.find('button[title="Áudio do sistema"]').trigger('click')
    await w.find('button[title="Áudio do sistema"]').trigger('click')
    await w.find('select[aria-label="Sem câmera"]').setValue('')
    await w.find('select[aria-label="Sem microfone"]').setValue('m1')
    // escolhe Janela (sem janelas disponíveis) -> mostra aviso vazio, atualiza com janela sem miniatura (placeholder)
    await w.find('button[title="Gravar uma janela específica"]').trigger('click')
    await flushPromises()
    expect(w.find('.mcard.on').text()).toBe('Janela')
    expect(w.find('.empty').exists()).toBe(true)
    b.tg = { ...b.tg, wins: [{ id: 9, title: 'Editor' }] }
    await w.find('button[title="Atualizar miniaturas"]').trigger('click')
    await flushPromises()
    expect(w.find('.tph').text()).toBe('Janela')
    // escolhe Área e cancela no seletor: desmarca Área e volta para o modo anterior (Janela)
    await w.find('button[title="Selecionar uma área da tela"]').trigger('click')
    await flushPromises()
    expect(w.find('.mcard.on').text()).toBe('Janela')
    // volta para Tela (também testa placeholder sem thumb em Tela) -> seleciona e clica Continuar
    b.tg = { monitors: [{ id: 1, name: 'Tela 1', w: 1920, h: 1080, x: 0, y: 0, primary: true }], wins: [{ id: 9, title: 'Editor', thumb: 'data:image/bmp;base64,AA==' }] }
    await w.find('button[title="Gravar uma tela inteira"]').trigger('click')
    await flushPromises()
    expect(w.find('.tph').text()).toBe('Tela')
    await w.find('.tcard').trigger('click')
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    await flushPromises()
    expect(w.find('.clock').text()).toBe('00:00')
    expect(b.calls.filter((c) => c[0] === 'fitBar').at(-1)![1]).toEqual({ w: 170, h: 48 }) // pílula
    expect(b.calls.find((c) => c[0] === 'start')![1]).toMatchObject({ sys: false, fps: 60, micId: 'm1', targetId: 1 })
    // pílula: sem botão de pausa; tudo arrastável menos o botão de parar
    expect(w.find('button[title="Pausar"]').exists()).toBe(false)
    expect(w.find('.bar.pill').attributes('data-tauri-drag-region')).toBeDefined()
    expect(w.find('.dot').attributes('data-tauri-drag-region')).toBeDefined()
    expect(w.find('.clock').attributes('data-tauri-drag-region')).toBeDefined()
    expect(w.find('button[title="Parar"]').attributes('data-tauri-drag-region')).toBeUndefined()
    // para (mostra Salvando… enquanto finaliza o arquivo)
    let resolveStop!: (p: string) => void
    b.stop = () => new Promise<string>((r) => {
      resolveStop = r
    })
    await w.find('button[title="Parar"]').trigger('click')
    await flushPromises()
    expect(w.find('.clock').text()).toBe('Salvando…')
    expect(w.find('button[title="Parar"]').attributes('disabled')).toBeDefined()
    b.st = { state: 'idle', secs: 0 }
    resolveStop(b.path)
    await flushPromises()
    // tela de detalhes pós-gravação: miniatura, metadados, renomear, abrir, gravar de novo e voltar
    expect(w.find('.done-body').exists()).toBe(true)
    expect(w.find('.dthumb img').exists()).toBe(true)
    await w.find('input[aria-label="Nome do arquivo"]').setValue('meu-video')
    await w.find('button[title="Salvar novo nome"]').trigger('click')
    await flushPromises()
    expect(b.calls).toContainEqual(['renameSaved', { path: 'C:\\Videos\\kapture.mp4', name: 'meu-video' }])
    // abrir vídeo e pasta
    await w.find('button[title="Abrir vídeo"]').trigger('click')
    await w.find('button[title="Abrir pasta do vídeo"]').trigger('click')
    expect(b.calls).toContainEqual(['openSaved', { path: b.path, folder: false }])
    expect(b.calls).toContainEqual(['openSaved', { path: b.path, folder: true }])
    // gravar de novo vai para preparação; voltar ao início fecha os detalhes
    await w.find('button[title="Gravar novamente"]').trigger('click')
    await flushPromises()
    expect(w.findAll('.mcard').length).toBe(3)
    await w.find('button[title="Voltar"]').trigger('click')
    await flushPromises()
    // testa também done sem miniatura (placeholder MP4) e botão Voltar ao início
    b.savedThumb = undefined
    await w.find('button[title="Gravar"]').trigger('click')
    await flushPromises()
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    await flushPromises()
    b.stop = async () => { b.st = { state: 'idle', secs: 0 }; return b.path }
    await w.find('button[title="Parar"]').trigger('click')
    await flushPromises()
    expect(w.find('.dthumb .tph').text()).toBe('MP4')
    await w.find('input[aria-label="Nome do arquivo"]').trigger('keydown.enter')
    await flushPromises()
    await w.find('button[title="Voltar ao início"]').trigger('click')
    await flushPromises()
    expect(w.find('.done-body').exists()).toBe(false)
    // minimizar e fechar
    await w.find('button[title="Minimizar"]').trigger('click')
    await w.find('button[title="Fechar"]').trigger('click')
    expect(b.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['minimize', 'close']))
    expect(w.find('[data-tauri-drag-region]').exists()).toBe(true)
    // erro ao iniciar gravação
    await w.find('button[title="Gravar"]').trigger('click')
    await flushPromises()
    b.fail = 'Falhou'
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    await flushPromises()
    expect(w.find('.err').text()).toBe('Falhou')
    expect(w.find('.err').attributes('data-tauri-drag-region')).toBeDefined()
    // cancela escolha e contagem regressiva (após erro ainda está em 'pick')
    b.fail = null
    await w.find('button[title="Voltar"]').trigger('click')
    await flushPromises()
    expect(w.findAll('.mcard').length).toBe(0)
    await w.find('button[title="Configurações"]').trigger('click')
    await w.find('button[title*="Contagem"]').trigger('click') // religa 3s
    await w.find('button[title="Voltar"]').trigger('click')
    await w.find('button[title="Gravar"]').trigger('click')
    await flushPromises()
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    expect(w.find('.cd').text()).toBe('Gravando em 3…')
    await w.find('button[title="Cancelar contagem"]').trigger('click')
    await flushPromises()
    expect(w.find('.cd').exists()).toBe(false)
    w.unmount()
    expect(b.subs('hotkey')).toBe(0)
  })
})

describe('WebcamApp', () => {
  it('mostra vídeo, erro e libera a câmera', async () => {
    const w = mount(WebcamApp)
    await flushPromises()
    expect(w.find('video').exists()).toBe(true)
    await w.find('.cam').trigger('wheel', { deltaY: -100 })
    expect(b.calls.some((c) => c[0] === 'fitSquare')).toBe(true)
    expect(w.find('.err').exists()).toBe(false)
    expect(w.find('[data-tauri-drag-region]').exists()).toBe(true)
    w.unmount()
    expect(m.stopped).toBe(1)
    m.fail = true
    const e = mount(WebcamApp)
    await flushPromises()
    expect(e.find('.err').text()).toContain('câmera')
  })
})

describe('RegionSelector', () => {
  it('arrasta, confirma e exibe etiqueta', async () => {
    const w = mount(RegionSelector, { attachTo: document.body })
    expect(w.find('.hint').exists()).toBe(true)
    await w.find('.ov').trigger('mousedown', { clientX: 10, clientY: 20 })
    await w.find('.ov').trigger('mousemove', { clientX: 210, clientY: 120 })
    expect(w.find('.tag').text()).toBe('200 × 100')
    await w.find('.ov').trigger('mouseup')
    // alça sudeste ativa durante o redimensionamento; cursor correspondente
    await w.find('.ov').trigger('mousemove', { clientX: 210, clientY: 120 })
    expect((w.find('.ov').element as HTMLElement).style.cursor).toBe('nwse-resize')
    await w.find('.ov').trigger('mousedown', { clientX: 210, clientY: 120 })
    await w.find('.ov').trigger('mousemove', { clientX: 200, clientY: 110 })
    expect(w.find('.hh.se.act').exists()).toBe(true)
    expect(w.find('.tag').text()).toBe('190 × 90')
    await w.find('.ov').trigger('mouseup')
    await w.find('.ov').trigger('mousemove', { clientX: 100, clientY: 70 })
    expect((w.find('.ov').element as HTMLElement).style.cursor).toBe('move')
    await w.find('.ov').trigger('mousemove', { clientX: 900, clientY: 900 })
    expect((w.find('.ov').element as HTMLElement).style.cursor).toBe('crosshair')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    expect(b.calls[0]).toEqual(['submitRegion', { x: 10, y: 20, w: 190, h: 90 }])
    b.fail = 'x'
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(w.find('.err').text()).toBe('x')
    w.unmount()
  })
})

describe('RegionSelector: botões', () => {
  it('Gravar nesta área confirma e Cancelar devolve null', async () => {
    const w = mount(RegionSelector, { attachTo: document.body })
    expect(w.find('.act').exists()).toBe(false)
    await w.find('.ov').trigger('mousedown', { clientX: 10, clientY: 20 })
    await w.find('.ov').trigger('mousemove', { clientX: 210, clientY: 120 })
    await w.find('.ov').trigger('mouseup')
    const [go, cancel] = w.findAll('.act')
    expect(go.text()).toBe('Gravar nesta área')
    expect(cancel.text()).toBe('Cancelar')
    // botões de proporção fixa: 1:1 ajusta para quadrado
    const rts = w.findAll('.rt')
    expect(rts.map((b) => b.text())).toEqual(['Livre', '16:9', '9:16', '4:3', '3:4', '1:1'])
    await rts[5].trigger('click')
    expect(w.find('.tag').text()).toBe('200 × 200')
    // a etiqueta é só informativa: não é botão
    expect(w.find('.tag').element.tagName).toBe('DIV')
    // clicar nos botões não começa um novo desenho
    await go.trigger('mousedown', { clientX: 10, clientY: 20 })
    await go.trigger('click')
    await cancel.trigger('click')
    await flushPromises()
    expect(b.calls.map((c) => c[1])).toEqual([{ x: 10, y: 0, w: 200, h: 200 }, null])
    w.unmount()
  })
})

describe('ToolbarApp: atualização', () => {
  const rel = 'https://github.com/klawdyo/kapture/releases/tag/v0.2.0'
  const dot = 'button[aria-label="Atualização disponível"]'
  const status = '[role="status"]'
  const pill = (w: ReturnType<typeof mount>) => w.find(status).text()

  it('ciclo automático: verifica, baixa, pede reinício e reinicia ao clicar', async () => {
    b.ver = '0.8.0'
    const u = new FakeUpdates()
    setPorts({ backend: b, media: m, updates: u })
    const w = mount(ToolbarApp)
    await flushPromises()
    expect(b.calls.some((c) => c[0] === 'updateStart')).toBe(true)
    expect(pill(w)).toBe('') // nada até o backend responder
    b.emit('upd', { kind: 'checking' })
    await flushPromises()
    expect(pill(w)).toBe('Verificando atualizações…')
    b.emit('upd', { kind: 'downloading', pct: 42 })
    await flushPromises()
    expect(pill(w)).toBe('Atualizando… 42%')
    b.emit('upd', { kind: 'ready', version: '0.9.0' })
    await flushPromises()
    expect(pill(w)).toBe('Reinicie para atualizar')
    await w.find(`${status} button`).trigger('click')
    expect(b.calls.at(-1)).toEqual(['updateApply', undefined])
    expect(u.calls).toEqual([])
    // modo compacto de gravação: sem status
    await w.find('button[title="Configurações"]').trigger('click')
    await w.find('button[title*="Contagem"]').trigger('click')
    await w.find('button[title="Voltar"]').trigger('click')
    await w.find('button[title="Gravar"]').trigger('click')
    await w.find('button[title="Gravar uma tela inteira"]').trigger('click')
    await flushPromises()
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    await flushPromises()
    expect(w.find('.pill').exists()).toBe(true)
    expect(w.find(status).exists()).toBe(false)
    w.unmount()
    expect(b.subs('upd')).toBe(0)
  })
  it('sem atualização ou erro: o texto some sem alarde', async () => {
    b.ver = '0.8.0'
    const u = new FakeUpdates()
    setPorts({ backend: b, media: m, updates: u })
    const w = mount(ToolbarApp)
    await flushPromises()
    b.emit('upd', { kind: 'checking' })
    b.emit('upd', { kind: 'none' })
    await flushPromises()
    expect(pill(w)).toBe('')
    expect(w.find('.err').exists()).toBe(false)
    w.unmount()
  })
  it('fallback: texto, bolinha, mensagem, Depois e Baixar', async () => {
    b.ver = '0.8.0'
    const u = new FakeUpdates()
    u.res = { version: '0.9.0', url: rel }
    setPorts({ backend: b, media: m, updates: u })
    const w = mount(ToolbarApp)
    await flushPromises()
    b.emit('upd', { kind: 'fallback' })
    await flushPromises()
    expect(u.calls).toEqual(['0.8.0'])
    expect(pill(w)).toBe('Atualização disponível')
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    await w.find(dot).trigger('click')
    expect(w.find('[role="dialog"]').text()).toContain('Nova: v0.9.0')
    await w.findAll('.act button')[1].trigger('click') // Depois
    expect(w.find('[role="dialog"]').exists()).toBe(false)
    expect(w.find(dot).exists()).toBe(true)
    await w.find(dot).trigger('click')
    await w.findAll('.act button')[0].trigger('click') // Baixar
    expect(b.calls).toContainEqual(['openUrl', rel])
    await w.find('button[title="Configurações"]').trigger('click')
    await w.find('button[title*="Contagem"]').trigger('click')
    await w.find('button[title="Voltar"]').trigger('click')
    await w.find('button[title="Gravar"]').trigger('click')
    await w.find('button[title="Gravar uma tela inteira"]').trigger('click')
    await flushPromises()
    await w.find('button[title="Iniciar gravação"]').trigger('click')
    await flushPromises()
    expect(w.find(dot).exists()).toBe(false)
    w.unmount()
  })
  it('fallback com erro de rede não mostra nada', async () => {
    const u = new FakeUpdates()
    u.fail = new Error('offline')
    setPorts({ backend: b, media: m, updates: u })
    const w = mount(ToolbarApp)
    await flushPromises()
    b.emit('upd', { kind: 'fallback' })
    await flushPromises()
    expect(w.find(dot).exists()).toBe(false)
    expect(pill(w)).toBe('')
    w.unmount()
  })
})

describe('entradas', () => {
  it.each(['../main', '../webcam', '../region'])('%s monta o app', async (f) => {
    vi.resetModules()
    document.body.innerHTML = '<div id="app"></div>'
    // Após resetModules o módulo de portas é novo: reinjeta os FAKEs nele.
    ;(await import('../ports')).setPorts({ backend: b, media: m, updates: new FakeUpdates() })
    await import(/* @vite-ignore */ f)
    await flushPromises()
    expect(document.querySelector('#app')!.children.length).toBeGreaterThan(0)
  })
})
