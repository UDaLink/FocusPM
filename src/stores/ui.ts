import { create } from 'zustand'

const AI_WIDTH_KEY = 'focuspm:ai-width'
const MIN_AI_WIDTH = 360
const MAX_AI_WIDTH = 640

function initialWidth(): number {
  if (typeof window === 'undefined') return 420
  const stored = Number(window.localStorage.getItem(AI_WIDTH_KEY))
  if (Number.isFinite(stored) && stored >= MIN_AI_WIDTH && stored <= MAX_AI_WIDTH) return stored
  return 420
}

interface UiState {
  aiOpen: boolean
  aiWidth: number
  mobileNavOpen: boolean
  unlockDialogOpen: boolean
  openAi: () => void
  closeAi: () => void
  toggleAi: () => void
  setAiWidth: (width: number) => void
  setMobileNavOpen: (open: boolean) => void
  openUnlockDialog: () => void
  closeUnlockDialog: () => void
}

export const useUiStore = create<UiState>((set, get) => ({
  aiOpen: false,
  aiWidth: initialWidth(),
  mobileNavOpen: false,
  unlockDialogOpen: false,
  openAi: () => set({ aiOpen: true }),
  closeAi: () => set({ aiOpen: false }),
  toggleAi: () => set({ aiOpen: !get().aiOpen }),
  setAiWidth: (width) => {
    const clamped = Math.min(MAX_AI_WIDTH, Math.max(MIN_AI_WIDTH, Math.round(width)))
    set({ aiWidth: clamped })
    if (typeof window !== 'undefined') window.localStorage.setItem(AI_WIDTH_KEY, String(clamped))
  },
  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  openUnlockDialog: () => set({ unlockDialogOpen: true }),
  closeUnlockDialog: () => set({ unlockDialogOpen: false }),
}))

export { MIN_AI_WIDTH, MAX_AI_WIDTH }