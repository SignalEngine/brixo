import { totals, type Ingredient, type Recipe } from '../src/cookSlides.js'

export const INGS: Ingredient[] = [
  { id: 'chicken', item: 'Chicken breast', qty: '400 g', kcal: 440, proteinG: 92, scale: true },
  { id: 'onion', item: 'Onions', qty: '2', kcal: 80, proteinG: 2, scale: true },
  { id: 'garlic', item: 'Garlic', qty: '3 cloves', kcal: 13, proteinG: 0 },
  { id: 'ginger', item: 'Ginger', qty: '20 g', kcal: 12, proteinG: 0 },
  { id: 'oil', item: 'Oil', qty: '1 tbsp', kcal: 120, proteinG: 0, scale: true },
  { id: 'curry', item: 'Curry powder', qty: '2 tbsp', kcal: 40, proteinG: 2 },
  { id: 'cumin', item: 'Cumin', qty: '1 tsp', kcal: 8, proteinG: 0 },
  { id: 'tomato', item: 'Chopped tomatoes', qty: '400 g', kcal: 80, proteinG: 4, scale: true },
  { id: 'yoghurt', item: 'Greek yoghurt', qty: '100 g', kcal: 120, proteinG: 10, scale: true },
  { id: 'water', item: 'Water', qty: '200 ml', kcal: 0, proteinG: 0 },
  { id: 'potato', item: 'Potatoes', qty: '300 g', kcal: 230, proteinG: 6, scale: true },
  { id: 'rice', item: 'Basmati rice', qty: '150 g', kcal: 520, proteinG: 12, scale: true },
  { id: 'salt', item: 'Salt', qty: 'to taste', kcal: 0, proteinG: 0 },
  { id: 'parsley', item: 'Parsley', qty: '10 g', kcal: 4, proteinG: 0 },
]
/** The real 11-25 curry, 2 people. */
export const CURRY: Recipe = { title: 'Chicken curry', people: 2, ingredients: INGS, slides: [{ text: 'Get out', getout: true }], totals: totals(INGS) }
