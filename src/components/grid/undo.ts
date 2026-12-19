import { useCallback, useSyncExternalStore } from 'react'
import type { GridUndoAction } from './types'

interface Stack {
  undo: GridUndoAction[]
  redo: GridUndoAction[]
  version: number
  listeners: Set<() => void>
}

const stacks = new Map<string, Stack>()
const MAX_HISTORY = 100

function stackOf(tableId: string): Stack {
  let stack = stacks.get(tableId)
  if (!stack) {
    stack = { undo: [], redo: [], version: 0, listeners: new Set() }
    stacks.set(tableId, stack)
  }
  return stack
}

function notify(stack: Stack) {
  stack.version += 1
  for (const listener of stack.listeners) listener()
}

export function pushGridUndo(tableId: string, action: GridUndoAction): void {
  const stack = stackOf(tableId)
  stack.undo.push(action)
  if (stack.undo.length > MAX_HISTORY) stack.undo.shift()
  stack.redo = []
  notify(stack)
}

export function getGridUndoState(tableId: string): {
  canUndo: boolean
  canRedo: boolean
  undoLabel?: string
  redoLabel?: string
} {
  const stack = stackOf(tableId)
  return {
    canUndo: stack.undo.length > 0,
    canRedo: stack.redo.length > 0,
    undoLabel: stack.undo[stack.undo.length - 1]?.label,
    redoLabel: stack.redo[stack.redo.length - 1]?.label,
  }
}

export async function undoGridAction(tableId: string): Promise<string | null> {
  const stack = stackOf(tableId)
  const action = stack.undo.pop()
  if (!action) return null
  try {
    await action.undo()
    stack.redo.push(action)
    notify(stack)
    return action.label
  } catch (error) {
    stack.undo.push(action)
    notify(stack)
    throw error
  }
}

export async function redoGridAction(tableId: string): Promise<string | null> {
  const stack = stackOf(tableId)
  const action = stack.redo.pop()
  if (!action) return null
  try {
    await action.redo()
    stack.undo.push(action)
    notify(stack)
    return action.label
  } catch (error) {
    stack.redo.push(action)
    notify(stack)
    throw error
  }
}

export function useGridUndoVersion(tableId: string): number {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stack = stackOf(tableId)
      stack.listeners.add(listener)
      return () => {
        stack.listeners.delete(listener)
      }
    },
    [tableId],
  )
  const getSnapshot = useCallback(() => stackOf(tableId).version, [tableId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
