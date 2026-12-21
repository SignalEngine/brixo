import { describe, expect, it } from 'vitest'
import { LIFE_PAGES } from '../src/homeView'

describe('kitchen on the Food page', () => {
  it('is the third card, after Meals', () => expect(LIFE_PAGES.food.slice(0, 3)).toEqual(['rings', 'meals', 'kitchen']))
  it('Shopping is the card right after Kitchen', () => expect(LIFE_PAGES.food.slice(0, 4)).toEqual(['rings', 'meals', 'kitchen', 'shopping']))
})
