export type MoodRating = 'up' | 'down' | null

export const toggleMoodRating = (current: MoodRating, selected: Exclude<MoodRating, null>): MoodRating =>
  current === selected ? null : selected

export const moodRatingLabel = (rating: Exclude<MoodRating, null>, text: string): string =>
  `${rating === 'up' ? 'Like' : 'Dislike'}: ${text.slice(0, 40)}`
