import { LABEL_NO_COOK, loadCook, saveCook } from './cooking.js'
import type { Cook } from './cookSlides.js'
import { mealLog } from './create.js'
import type { Store } from './store.js'
import { addTurn } from './turns.js'

// "Done cooking": his share is logged once (totals x his share), her numbers go to the Hub app chat with a Copy key. Pure Hub code, no model.
type Nums = { kcal: number; proteinG: number }
export function cookShares(c: Cook): { you: Nums; her: Nums | null } {
  const t = c.recipe.totals, p = c.recipe.people
  const you = { kcal: Math.round(t.kcal * c.split), proteinG: Math.round(t.proteinG * c.split) }
  if (p === 1) return { you, her: null }
  const f = p === 2 ? 1 - c.split : (1 - c.split) / (p - 1) // 3 or more: each of the others gets an equal part of the rest
  return { you, her: { kcal: Math.round(t.kcal * f), proteinG: Math.round(t.proteinG * f) } }
}

/** Confirm the split: one meal row and one chat turn. No await anywhere, so two calls cannot both pass the stage check. */
export function cookFinish(store: Store, nowIso: string): { cook: Cook | null; line: string; her: string | null } {
  const c = loadCook(store.db, nowIso)
  if (!c) return { cook: null, line: LABEL_NO_COOK, her: null }
  if (c.stage === 'logged') return { cook: c, line: 'Already logged.', her: null }
  if (c.stage !== 'split') return { cook: c, line: 'Say done cooking first.', her: null }
  const { you, her } = cookShares(c), r = c.recipe
  const log = mealLog(store, { description: r.people === 1 ? r.title : `${r.title} (my share)`, kcal: you.kcal, proteinG: you.proteinG, carbsG: null, fatG: null },
    `cooked with Brixo: ${r.title}, ${Math.round(c.split * 100)}% of ${r.totals.kcal} kcal`, nowIso)
  const herText = her ? `Dinner tonight, ${r.title}: your portion was about ${her.kcal} kcal and ${her.proteinG} g protein.` : null
  if (herText) addTurn(store.db, { at: nowIso, source: 'push', who: 'lily', text: herText, keys: [{ text: 'Copy', data: 'copy' }] })
  const next: Cook = { ...c, stage: 'logged', logged: { at: nowIso, logId: log.id, kcal: you.kcal, proteinG: you.proteinG }, at: nowIso }
  saveCook(store.db, next)
  return { cook: next, her: herText, line: `Logged ${you.kcal} kilocalories and ${you.proteinG} grams of protein for you.${her ? ' Her numbers are in the Hub app.' : ''}` }
}
