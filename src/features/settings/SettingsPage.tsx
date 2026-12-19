import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Palette,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  PageHeader,
  SegmentedControl,
  Switch,
  Tabs,
} from '@/components/ui'
import { useSettings } from '@/db/hooks'
import { saveLocalSettings } from '@/db/repo'
import {
  clearAllData,
  exportBackup,
  importBackup,
  isValidBackup,
  type BackupFile,
} from '@/db/backup'
import { DavClient } from '@/sync/dav'
import { useSyncStore } from '@/stores/sync'
import { fmtDateTime } from '@/lib/utils'
import {
  DEFAULT_AI_CONFIG,
  DEFAULT_SYNC_CONFIG,
  type AIConfig,
  type LocalSettings,
  type SyncConfig,
} from '@/types/models'

type SettingsTab = 'ai' | 'sync' | 'data' | 'appearance'

const APP_VERSION = '1.1.0'
const REPO_URL = 'https://github.com/UDaLink/FocusPM'

export default function SettingsPage() {
  const settings = useSettings()
  const [tab, setTab] = useState<SettingsTab>('ai')

  const [aiForm, setAiForm] = useState<AIConfig>(DEFAULT_AI_CONFIG)
  const [syncForm, setSyncForm] = useState<SyncConfig>(DEFAULT_SYNC_CONFIG)
  const [showAiKey, setShowAiKey] = useState(false)
  const [showDavPassword, setShowDavPassword] = useState(false)
  const [initialized, setInitialized] = useState(false)

  const [aiSaving, setAiSaving] = useState(false)
  const [aiTesting, setAiTesting] = useState(false)
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  const [syncSaving, setSyncSaving] = useState(false)
  const [syncTesting, setSyncTesting] = useState(false)
  const [syncTestResult, setSyncTestResult] = useState<{ ok: boolean; message: string } | null>(
    null,
  )

  const [passphrase, setPassphrase] = useState('')
  const [rememberOnUnlock, setRememberOnUnlock] = useState(true)
  const [unlocking, setUnlocking] = useState(false)
  const [syncing, setSyncing] = useState(false)

  const [importCandidate, setImportCandidate] = useState<BackupFile | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [dataBusy, setDataBusy] = useState(false)
  const importInputRef = useRef<HTMLInputElement>(null)

  const syncKey = useSyncStore((state) => state.key)
  const syncMeta = useSyncStore((state) => state.meta)
  const syncStatus = useSyncStore((state) => state.status)
  const syncError = useSyncStore((state) => state.error)
  const lastSyncAt = useSyncStore((state) => state.lastSyncAt)
  const lastSummary = useSyncStore((state) => state.lastSummary)
  const unlock = useSyncStore((state) => state.unlock)
  const lock = useSyncStore((state) => state.lock)
  const syncNow = useSyncStore((state) => state.syncNow)

  useEffect(() => {
    if (settings && !initialized) {
      setAiForm({ ...DEFAULT_AI_CONFIG, ...settings.ai })
      setSyncForm({ ...DEFAULT_SYNC_CONFIG, ...settings.sync })
      setRememberOnUnlock(settings.sync.rememberKey)
      setInitialized(true)
    }
  }, [settings, initialized])

  const handleSaveAi = async () => {
    setAiSaving(true)
    try {
      await saveLocalSettings({
        ai: {
          baseUrl: aiForm.baseUrl.trim(),
          apiKey: aiForm.apiKey.trim(),
          chatModel: aiForm.chatModel.trim(),
          visionModel: aiForm.visionModel.trim(),
        },
      })
      toast.success('AI 模型配置已保存（仅保存在本机浏览器）')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
    } finally {
      setAiSaving(false)
    }
  }

  const handleTestAi = async () => {
    setAiTestResult(null)
    if (!aiForm.baseUrl.trim() || !aiForm.apiKey.trim() || !aiForm.chatModel.trim()) {
      setAiTestResult({ ok: false, message: '请先填写 Base URL、API Key 与对话模型' })
      return
    }
    setAiTesting(true)
    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: aiForm.baseUrl.trim(),
          apiKey: aiForm.apiKey.trim(),
          model: aiForm.chatModel.trim(),
          messages: [{ role: 'user', content: '请只回复：ok' }],
          stream: false,
          maxTokens: 16,
        }),
      })
      const text = await response.text()
      let parsed: Record<string, unknown> | null = null
      try {
        parsed = JSON.parse(text) as Record<string, unknown>
      } catch {
        parsed = null
      }
      if (!response.ok) {
        const message =
          (parsed?.error as string | undefined) ?? `连接失败（HTTP ${response.status}）`
        setAiTestResult({ ok: false, message })
        return
      }
      const choices = parsed?.choices as Array<{ message?: { content?: string } }> | undefined
      const reply = choices?.[0]?.message?.content?.trim() || '（模型已响应）'
      setAiTestResult({ ok: true, message: `连接成功，模型回复：${reply.slice(0, 60)}` })
    } catch (error) {
      setAiTestResult({
        ok: false,
        message: error instanceof Error ? error.message : '连接测试失败',
      })
    } finally {
      setAiTesting(false)
    }
  }

  const handleSaveSync = async (): Promise<boolean> => {
    const davUrl = syncForm.davUrl.trim()
    if (!davUrl || !syncForm.username.trim() || !syncForm.appPassword.trim()) {
      setSyncTestResult({ ok: false, message: '请先填写 WebDAV 地址、账号与应用密码' })
      return false
    }
    setSyncSaving(true)
    try {
      await saveLocalSettings({
        sync: {
          davUrl: davUrl.endsWith('/') ? davUrl : `${davUrl}/`,
          username: syncForm.username.trim(),
          appPassword: syncForm.appPassword.trim(),
          rememberKey: syncForm.rememberKey,
          autoSync: syncForm.autoSync,
        },
      })
      toast.success('云同步配置已保存')
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '保存失败')
      return false
    } finally {
      setSyncSaving(false)
    }
  }

  const handleTestSync = async () => {
    setSyncTestResult(null)
    if (!syncForm.davUrl.trim() || !syncForm.username.trim() || !syncForm.appPassword.trim()) {
      setSyncTestResult({ ok: false, message: '请先填写 WebDAV 地址、账号与应用密码' })
      return
    }
    setSyncTesting(true)
    try {
      await saveLocalSettings({
        sync: {
          davUrl: syncForm.davUrl.trim(),
          username: syncForm.username.trim(),
          appPassword: syncForm.appPassword.trim(),
          rememberKey: syncForm.rememberKey,
          autoSync: syncForm.autoSync,
        },
      })
      const client = new DavClient({
        url: syncForm.davUrl.trim(),
        username: syncForm.username.trim(),
        appPassword: syncForm.appPassword.trim(),
      })
      await client.test()
      setSyncTestResult({ ok: true, message: 'WebDAV 连接成功，账号与应用密码有效' })
    } catch (error) {
      setSyncTestResult({
        ok: false,
        message: error instanceof Error ? error.message : '连接测试失败',
      })
    } finally {
      setSyncTesting(false)
    }
  }

  const handleUnlockAndSync = async () => {
    if (!passphrase.trim()) {
      toast.error('请输入同步口令')
      return
    }
    setUnlocking(true)
    try {
      await unlock(passphrase, rememberOnUnlock)
      setPassphrase('')
      toast.success('同步口令验证通过，开始同步…')
      try {
        const summary = await syncNow()
        if (summary) toast.success('同步完成')
      } catch (error) {
        toast.error(error instanceof Error ? error.message : '同步失败')
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '解锁失败')
    } finally {
      setUnlocking(false)
    }
  }

  const handleSyncNow = async () => {
    setSyncing(true)
    try {
      await handleSaveSync()
      const summary = await syncNow()
      if (summary) toast.success('同步完成')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  const handleLock = async () => {
    await lock()
    toast.success('已锁定并清除本机保存的同步密钥')
  }

  const handleExport = async () => {
    setDataBusy(true)
    try {
      const backup = await exportBackup()
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')
      anchor.href = url
      anchor.download = `focuspm-backup-${stamp}.json`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success('备份已导出（明文 JSON，请妥善保管）')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导出失败')
    } finally {
      setDataBusy(false)
    }
  }

  const handlePickImport = async (fileList: FileList | null) => {
    const file = fileList?.[0]
    if (importInputRef.current) importInputRef.current.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = JSON.parse(text) as unknown
      if (!isValidBackup(parsed)) {
        toast.error('文件不是有效的 FocusPM 备份（需要 v1 格式的 JSON）')
        return
      }
      setImportCandidate(parsed)
    } catch {
      toast.error('读取备份文件失败：不是合法的 JSON 文件')
    }
  }

  const handleConfirmImport = async () => {
    if (!importCandidate) return
    setDataBusy(true)
    try {
      const result = await importBackup(importCandidate)
      toast.success(`导入完成，共恢复 ${result.imported} 条记录`)
      setImportCandidate(null)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '导入失败')
    } finally {
      setDataBusy(false)
    }
  }

  const handleClear = async () => {
    setDataBusy(true)
    try {
      await clearAllData()
      toast.success('本地业务数据已清空（AI 与云同步配置保留）')
      setClearOpen(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '清空失败')
    } finally {
      setDataBusy(false)
    }
  }

  const handleTheme = async (theme: LocalSettings['theme']) => {
    await saveLocalSettings({ theme })
    toast.success('外观已更新')
  }

  const counts = lastSummary
    ? `上传变更 ${lastSummary.uploadedRecords} 条，下载变更 ${lastSummary.downloadedRecords} 条，文件上传 ${lastSummary.uploadedFiles} / 下载 ${lastSummary.downloadedFiles}，耗时 ${(lastSummary.durationMs / 1000).toFixed(1)}s${
        lastSummary.skippedCollections > 0
          ? `（跳过 ${lastSummary.skippedCollections} 个未变化集合）`
          : ''
      }${lastSummary.accelerated ? ' · 本机服务加速' : ''}`
    : ''

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="系统管理" description="AI 模型、云同步、数据管理以及外观与关于" />

      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'ai', label: 'AI 模型' },
          { value: 'sync', label: '云同步' },
          { value: 'data', label: '数据管理' },
          { value: 'appearance', label: '外观与关于' },
        ]}
        className="mb-4"
      />

      {tab === 'ai' && (
        <Card className="p-4">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              AI 模型配置
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              采用 OpenAI 兼容协议，自备 API Key。支持
              DeepSeek、阿里云百炼、火山方舟、Kimi、OpenAI、OpenRouter 等；Key
              仅保存在本机浏览器，请求经部署的 Serverless 代理转发，不经过第三方服务器存储。
            </p>
          </div>
          <div className="space-y-3">
            <Field
              label="Base URL"
              required
              hint="例如 DeepSeek：https://api.deepseek.com/v1；可点击「连接测试」前先保存配置"
            >
              <Input
                value={aiForm.baseUrl}
                onChange={(event) => setAiForm({ ...aiForm, baseUrl: event.target.value })}
                placeholder="https://api.deepseek.com/v1"
              />
            </Field>
            <Field label="API Key" required>
              <div className="flex items-center gap-1.5">
                <Input
                  type={showAiKey ? 'text' : 'password'}
                  value={aiForm.apiKey}
                  onChange={(event) => setAiForm({ ...aiForm, apiKey: event.target.value })}
                  placeholder="sk-…"
                  autoComplete="off"
                  className="font-mono"
                />
                <Button
                  variant="secondary"
                  size="icon"
                  title={showAiKey ? '隐藏 API Key' : '显示 API Key'}
                  aria-label={showAiKey ? '隐藏 API Key' : '显示 API Key'}
                  onClick={() => setShowAiKey((value) => !value)}
                >
                  {showAiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </Button>
              </div>
            </Field>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="对话模型" required hint="用于对话、工具调用与资料文字解析">
                <Input
                  value={aiForm.chatModel}
                  onChange={(event) => setAiForm({ ...aiForm, chatModel: event.target.value })}
                  placeholder="deepseek-chat"
                />
              </Field>
              <Field label="视觉模型" hint="上传图片资料时使用；留空则上传图片时会提示先配置">
                <Input
                  value={aiForm.visionModel}
                  onChange={(event) => setAiForm({ ...aiForm, visionModel: event.target.value })}
                  placeholder="如：deepseek-vl / qwen-vl-max"
                />
              </Field>
            </div>

            {aiTestResult && (
              <div
                className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                  aiTestResult.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {aiTestResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span className="break-all">{aiTestResult.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="primary" disabled={aiSaving} onClick={() => void handleSaveAi()}>
                <Save className="h-3.5 w-3.5" />
                {aiSaving ? '保存中…' : '保存配置'}
              </Button>
              <Button variant="secondary" disabled={aiTesting} onClick={() => void handleTestAi()}>
                {aiTesting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {aiTesting ? '测试中…' : '连接测试'}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {tab === 'sync' && (
        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-4">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                <Cloud className="h-4 w-4 text-blue-600" />
                WebDAV 云同步（坚果云）
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                数据经端到端加密后存入你的 WebDAV 目录{' '}
                <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">FocusPM/</code>
                ，云端只保存密文；同步口令与 WebDAV 凭证只保存在本机。坚果云 WebDAV
                不支持浏览器跨域访问，由 Serverless 代理转发；在运行了 FocusPM
                本机服务（127.0.0.1:8788）的电脑上，线上版会自动改走本机服务直连坚果云以加速同步。
              </p>
            </div>
            <div className="space-y-3">
              <Field
                label="WebDAV 地址"
                required
                hint="坚果云默认：https://dav.jianguoyun.com/dav/"
              >
                <Input
                  value={syncForm.davUrl}
                  onChange={(event) => setSyncForm({ ...syncForm, davUrl: event.target.value })}
                  placeholder="https://dav.jianguoyun.com/dav/"
                />
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="WebDAV 账号" required hint="坚果云登录邮箱">
                  <Input
                    value={syncForm.username}
                    onChange={(event) => setSyncForm({ ...syncForm, username: event.target.value })}
                    autoComplete="off"
                    placeholder="name@example.com"
                  />
                </Field>
                <Field
                  label="WebDAV 应用密码"
                  required
                  hint="在坚果云「账户信息 → 安全选项 → 第三方应用管理」中生成，不是登录密码"
                >
                  <div className="flex items-center gap-1.5">
                    <Input
                      type={showDavPassword ? 'text' : 'password'}
                      value={syncForm.appPassword}
                      onChange={(event) =>
                        setSyncForm({ ...syncForm, appPassword: event.target.value })
                      }
                      autoComplete="off"
                      className="font-mono"
                    />
                    <Button
                      variant="secondary"
                      size="icon"
                      title={showDavPassword ? '隐藏应用密码' : '显示应用密码'}
                      aria-label={showDavPassword ? '隐藏应用密码' : '显示应用密码'}
                      onClick={() => setShowDavPassword((value) => !value)}
                    >
                      {showDavPassword ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </Field>
              </div>
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Switch
                    checked={syncForm.autoSync}
                    onChange={(checked) => setSyncForm({ ...syncForm, autoSync: checked })}
                    label="自动同步"
                  />
                  自动同步（变更停止约 2 秒后自动上传/拉取）
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <Switch
                    checked={syncForm.rememberKey}
                    onChange={(checked) => setSyncForm({ ...syncForm, rememberKey: checked })}
                    label="记住此设备"
                  />
                  记住此设备（免输口令）
                </label>
              </div>

              {syncTestResult && (
                <div
                  className={`flex items-start gap-2 rounded-md border px-3 py-2 text-xs ${
                    syncTestResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {syncTestResult.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="break-all">{syncTestResult.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button
                  variant="primary"
                  disabled={syncSaving}
                  onClick={() => void handleSaveSync()}
                >
                  <Save className="h-3.5 w-3.5" />
                  {syncSaving ? '保存中…' : '保存配置'}
                </Button>
                <Button
                  variant="secondary"
                  disabled={syncTesting}
                  onClick={() => void handleTestSync()}
                >
                  {syncTesting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  {syncTesting ? '测试中…' : '测试连接'}
                </Button>
              </div>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
                <KeyRound className="h-4 w-4 text-blue-600" />
                同步口令与同步状态
              </h2>
              {syncKey && syncMeta ? (
                <Badge tone="green">已解锁</Badge>
              ) : (
                <Badge tone="amber">未解锁</Badge>
              )}
            </div>

            {!syncKey || !syncMeta ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  同步口令用于派生全库加密密钥（PBKDF2-SHA256，31
                  万次迭代）。首次在新设备使用时输入同一口令即可拉取并解密云端数据；口令不会上传，遗失无法找回。
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <Input
                    type="password"
                    value={passphrase}
                    onChange={(event) => setPassphrase(event.target.value)}
                    placeholder="输入同步口令"
                    autoComplete="off"
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void handleUnlockAndSync()
                    }}
                    className="sm:flex-1"
                  />
                  <Button
                    variant="primary"
                    disabled={unlocking}
                    onClick={() => void handleUnlockAndSync()}
                  >
                    {unlocking ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <KeyRound className="h-3.5 w-3.5" />
                    )}
                    {unlocking ? '验证中…' : '解锁并同步'}
                  </Button>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={rememberOnUnlock}
                    onChange={(event) => setRememberOnUnlock(event.target.checked)}
                    className="h-3.5 w-3.5 accent-blue-600"
                  />
                  在此设备记住密钥（下次打开自动同步；共用电脑请勿勾选）
                </label>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-2 dark:text-slate-300">
                  <p>
                    上次同步时间：
                    <span className="font-medium">
                      {lastSyncAt ? fmtDateTime(lastSyncAt) : '尚未同步'}
                    </span>
                  </p>
                  <p>
                    同步状态：
                    <span className="font-medium">
                      {syncStatus === 'syncing'
                        ? '同步中…'
                        : syncStatus === 'error'
                          ? `失败：${syncError ?? '未知错误'}`
                          : '已解锁'}
                    </span>
                  </p>
                  {counts && <p className="sm:col-span-2">上次结果：{counts}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    disabled={syncing || syncStatus === 'syncing'}
                    onClick={() => void handleSyncNow()}
                  >
                    {syncing || syncStatus === 'syncing' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    立即同步
                  </Button>
                  <Button variant="secondary" onClick={() => void handleLock()}>
                    锁定并清除本机密钥
                  </Button>
                </div>
                <p className="text-[11px] text-slate-400">
                  锁定后需要重新输入同步口令才能同步；如果忘记口令将无法解密云端数据，请务必牢记。
                </p>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'data' && (
        <Card className="p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
            <Database className="h-4 w-4 text-blue-600" />
            本地数据管理
          </h2>
          <p className="mt-1 mb-4 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            所有业务数据默认保存在本机浏览器 IndexedDB 中。可随时导出明文 JSON 备份（不包含 AI /
            WebDAV 配置与归档文件原件），或在其他设备导入恢复。
          </p>

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">导出备份</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  导出全部项目、任务、资源档案、客户档案、对话等业务数据的明文 JSON 文件
                </p>
              </div>
              <Button variant="secondary" disabled={dataBusy} onClick={() => void handleExport()}>
                <Download className="h-3.5 w-3.5" />
                导出 JSON
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
              <div>
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100">导入备份</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  从 FocusPM 导出的 JSON 文件恢复；导入会覆盖当前全部业务数据
                </p>
              </div>
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(event) => void handlePickImport(event.target.files)}
              />
              <Button
                variant="secondary"
                disabled={dataBusy}
                onClick={() => importInputRef.current?.click()}
              >
                <Upload className="h-3.5 w-3.5" />
                选择备份文件
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 p-3 dark:border-red-900/60">
              <div>
                <p className="text-sm font-medium text-red-700 dark:text-red-300">清空本地数据</p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  删除本机全部项目、资源档案、客户档案、资料与对话记录并恢复默认模板；不会删除云端同步数据，也不会清除
                  AI 与 WebDAV 配置
                </p>
              </div>
              <Button variant="danger" disabled={dataBusy} onClick={() => setClearOpen(true)}>
                <Trash2 className="h-3.5 w-3.5" />
                清空数据
              </Button>
            </div>
          </div>
        </Card>
      )}

      {tab === 'appearance' && (
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800 dark:text-slate-100">
              <Palette className="h-4 w-4 text-blue-600" />
              外观
            </h2>
            <p className="mt-1 mb-3 text-xs text-slate-500 dark:text-slate-400">
              选择界面主题，主色为经典蓝 #2563EB
            </p>
            <SegmentedControl
              value={settings?.theme ?? 'system'}
              onChange={(value) => void handleTheme(value)}
              options={[
                { value: 'light', label: '亮色' },
                { value: 'dark', label: '暗色' },
                { value: 'system', label: '跟随系统' },
              ]}
            />
          </Card>

          <Card className="p-4">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
              关于 FocusPM
            </h2>
            <div className="mt-3 space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              <p>
                <span className="text-slate-400">版本：</span>
                {APP_VERSION}
              </p>
              <p>
                <span className="text-slate-400">定位：</span>
                面向个人项目经理的本地优先（Local-first）项目管理工作台，支持 PWA
                安装、离线使用与端到端加密的 WebDAV 跨设备同步。
              </p>
              <p>
                <span className="text-slate-400">开源协议：</span>
                MIT License · Copyright (c) 2026 UDaLink
              </p>
              <p>
                <span className="text-slate-400">代码仓库：</span>
                <a
                  href={REPO_URL}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-blue-600 hover:underline dark:text-blue-400"
                >
                  {REPO_URL}
                </a>
              </p>
            </div>
          </Card>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(importCandidate)}
        title="导入并覆盖当前数据"
        description={
          importCandidate
            ? `备份导出于 ${fmtDateTime(importCandidate.exportedAt)}，包含 ${Object.values(importCandidate.collections).reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0)} 条记录。导入将覆盖当前全部业务数据（包括项目和对话），确定继续吗？`
            : ''
        }
        confirmText={dataBusy ? '导入中…' : '确认导入'}
        danger
        onClose={() => setImportCandidate(null)}
        onConfirm={handleConfirmImport}
      />

      <ConfirmDialog
        open={clearOpen}
        title="清空本地数据"
        description="此操作不可恢复：本机全部项目、任务、资源档案、客户档案、归档资料与对话记录都会被删除（云端已同步的数据不受影响）。确定清空吗？"
        confirmText={dataBusy ? '清空中…' : '确认清空'}
        danger
        onClose={() => setClearOpen(false)}
        onConfirm={handleClear}
      />
    </div>
  )
}
