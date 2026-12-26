/** Projectie: subtabs. Elk onderdeel heeft een eigen bestand. */
import { h } from '../dom.js'
import { forget } from '../ui.js'
import { controls } from './controls.js'
import { growthScreen } from './growth.js'
import { pensionScreen } from './pension.js'
import { deathScreen } from './death.js'
import { giftScreen } from './gift.js'

const PARTS = [['growth', 'Groei', growthScreen], ['pension', 'Pensioen', pensionScreen], ['death', 'Overlijden', deathScreen], ['gift', 'Schenken', giftScreen]]

export function projectionScreen(app) {
  const now = PARTS.find(p => p[0] === app.ui.part) ?? PARTS[0]
  const open = key => { app.ui.part = key; app.ui.messages = {}; forget(app, 'pro.'); app.refresh() }
  return [h('h1', null, 'Projectie'),
    h('div', { class: 'subtabs' }, controls(app).choice('Onderdeel van projectie', PARTS.map(([key, name]) => ['part-' + key, name, key === now[0], () => open(key)]))),
    now[2](app)]
}
