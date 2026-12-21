declare module 'canvas-confetti' {
  const confetti: (opts?: { particleCount?: number; spread?: number; angle?: number; startVelocity?: number; scalar?: number; ticks?: number; shapes?: string[]; origin?: { x?: number; y?: number }; colors?: string[]; disableForReducedMotion?: boolean; zIndex?: number }) => Promise<null> | null
  export default confetti
}
