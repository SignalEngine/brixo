import type { Action, Ai, UnderstandInput } from '../src/ai.js'

// Canned actions for every message; `inputs` records what the model was shown.
export const fakeAi = (over: Partial<Ai> & { actions?: Action[] | ((i: UnderstandInput) => Action[]) } = {}): Ai & { inputs: UnderstandInput[] } => {
  const inputs: UnderstandInput[] = []
  const { actions = [], ...rest } = over
  return {
    inputs,
    understand: async (i) => { inputs.push(i); return typeof actions === 'function' ? actions(i) : actions },
    understandPhoto: async () => { throw new Error('unused') },
    understandDoc: async () => { throw new Error('unused') },
    summarize: async () => { throw new Error('unused') },
    groceryAdvice: async () => { throw new Error('unused') },
    dayDigest: async () => { throw new Error('unused') },
    bookFromEmail: async () => { throw new Error('unused') },
    dateFromEmail: async () => { throw new Error('unused') },
    mailMeeting: async () => { throw new Error('unused') },
    webAnswer: async () => { throw new Error('unused') },
    storySoFar: async () => { throw new Error('unused') },
    webRecaps: async () => { throw new Error('unused') },
    recapSources: async () => { throw new Error('unused') },
    recapsFromPages: async () => { throw new Error('unused') },
    answer: async () => { throw new Error('unused') },
    breakdown: async () => { throw new Error('unused') },
    weeklyReview: async () => { throw new Error('unused') },
    draftReply: async () => { throw new Error('unused') },
    speak: async () => { throw new Error('unused') },
    line: async () => null,
    nameSession: async () => { throw new Error('unused') },
    artStyle: async () => { throw new Error('unused') },
    characterLook: async () => { throw new Error('unused') },
    comicTags: async () => { throw new Error('unused') },
    comicPlaces: async () => [],
    comicStoryboard: async () => { throw new Error('unused') },
    chapterBrief: async () => { throw new Error('unused') },
    gameQuests: async () => { throw new Error('unused') },
    seasonIntro: async () => { throw new Error('unused') },
    artFeedback: async () => { throw new Error('unused') },
    checkPanel: async () => ({ ok: true, problems: [] }),
    describeLook: async () => 'a man in his thirties, short dark hair, glasses',
    nameObject: async () => ({ en: 'a cup', ru: 'чашка' }),
    readLabel: async () => ({ what: 'a cup', ingredient: null, swapFor: null }),
    ...rest,
  }
}

export const MEAL = { description: 'toast', kcal: 200, proteinG: 6, carbsG: 30, fatG: 5 }

// opus_demo layout: [len BE32][final range BE32][packet]. TOC 0x48 = SILK WB 20 ms, one frame (960 samples).
export const demo = (n: number) => Buffer.concat(Array.from({ length: n }, (_, i) => {
  const p = Buffer.from([0x48, i, 1, 2, 3])
  const h = Buffer.alloc(8)
  h.writeUInt32BE(p.length, 0)
  return Buffer.concat([h, p])
}))
