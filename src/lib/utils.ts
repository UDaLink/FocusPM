import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { addDays, differenceInCalendarDays, format, isValid, parseISO } from 'date-fns'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function todayISO(): string {
  return format(new Date(), 'yyyy-MM-dd')
}

export function addDaysISO(date: string, amount: number): string {
  const base = parseDateSafe(date) ?? new Date()
  return format(addDays(base, amount), 'yyyy-MM-dd')
}

export function parseDateSafe(value?: string | null): Date | null {
  if (!value) return null
  const date = parseISO(value)
  return isValid(date) ? date : null
}

export function fmtDate(value?: string | null, fallback = '—'): string {
  const date = parseDateSafe(value)
  return date ? format(date, 'yyyy-MM-dd') : fallback
}

export function fmtDateTime(value?: string | number | null, fallback = '—'): string {
  if (value === undefined || value === null || value === '') return fallback
  const date = typeof value === 'number' ? new Date(value) : parseDateSafe(String(value))
  return date && isValid(date) ? format(date, 'yyyy-MM-dd HH:mm') : fallback
}

export function fmtTime(ts: number): string {
  return format(new Date(ts), 'HH:mm')
}

export function fmtMonthDay(value?: string | number | null): string {
  if (value === undefined || value === null || value === '') return '—'
  const date = typeof value === 'number' ? new Date(value) : parseDateSafe(String(value))
  return date && isValid(date) ? format(date, 'MM-dd') : '—'
}

/** 两个日期字符串相差的天数（b - a） */
export function diffDays(a: string, b: string): number {
  const da = parseDateSafe(a)
  const db = parseDateSafe(b)
  if (!da || !db) return 0
  return differenceInCalendarDays(db, da)
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function truncate(text: string, length = 60): string {
  if (text.length <= length) return text
  return `${text.slice(0, length)}…`
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
}

export function stripUndefined<T extends Record<string, unknown>>(obj: T): T {
  const result = {} as T
  for (const key of Object.keys(obj) as (keyof T)[]) {
    if (obj[key] !== undefined) result[key] = obj[key]
  }
  return result
}