import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Calendar,
  Clipboard,
  Download,
  FlaskConical,
  RefreshCw,
  Shuffle
} from 'lucide-react'
import { GuidedTutorial, type TutorialStep } from './GuidedTutorial'
import { PasteGrid, type PasteGridIssue } from './paste-grid/PasteGrid'
import exampleAnimals from '../example_data/animals.csv?raw'
import './App.css'
import './experience.css'
import './overhaul.css'

interface AnimalInput {
  AnimalID: string
  Tag: string
  Sex: string
  Genotype: string
  Cage: string
}

type BalanceField = 'Genotype' | 'Sex' | 'Cage'

interface ProtocolPreset {
  id: string
  name: string
  learning_days: number
  reversal_days: number
  trials_per_day: number
  balance_by: BalanceField[]
  max_consecutive_repeats: number
}

interface ScheduleSettings {
  learning_days: number
  reversal_days: number
  trials_per_day: number
  balance_by: BalanceField[]
  max_consecutive_repeats: number
}

interface DayTable {
  day: number
  type: 'Learning' | 'Reversal'
  header: string[]
  rows: (string | number)[][]
}

interface ScheduleData {
  success: boolean
  seed: number
  requested_seed: number | null
  algorithm_version: string
  preset_name: string
  animals: AnimalInput[]
  settings: ScheduleSettings
  locked_exit_arms: Record<string, number>
  use_example: boolean
  exit_arm_map: Record<string, number>
  day_tables: DayTable[]
}

interface SavedRun {
  format: 'easylab-ymaze-run'
  version: 1
  saved_at: string
  input_text: string
  use_example: boolean
  requested_seed: number | null
  schedule: ScheduleData
  reviewed: boolean
}

interface YmazeDraft {
  version: 1
  input_text: string
  use_example: boolean
  learning_days: number
  reversal_days: number
  trials_per_day: number
  balance_by: BalanceField[]
  max_consecutive_repeats: number
  preset_name: string
  selected_preset_id: string
  locked_exit_arms: Record<string, number>
  use_seed: boolean
  seed: number
}

const PRESET_KEY = 'easylab-next:ymaze:presets:v1'
const REVIEW_KEY = 'easylab-next:ymaze:reviewed-run:v1'
const DRAFT_KEY = 'easylab-next:ymaze:draft:v1'
const DEFAULT_PRESET: ProtocolPreset = {
  id: 'standard-learning-reversal',
  name: 'Standard learning and reversal',
  learning_days: 3,
  reversal_days: 2,
  trials_per_day: 10,
  balance_by: ['Genotype', 'Sex', 'Cage'],
  max_consecutive_repeats: 2,
}

const folderSessionAtStartup = () => typeof window !== 'undefined'
  && typeof (window as typeof window & { __easyLabFlush?: unknown }).__easyLabFlush === 'function'

function readYmazeDraft(): YmazeDraft | null {
  if (!folderSessionAtStartup()) return null
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<YmazeDraft>
    if (value.version !== 1 || typeof value.input_text !== 'string' || typeof value.use_example !== 'boolean') return null
    if (![value.learning_days, value.reversal_days, value.trials_per_day, value.max_consecutive_repeats, value.seed].every(item => typeof item === 'number' && Number.isFinite(item))) return null
    if (!Array.isArray(value.balance_by) || value.balance_by.some(item => !['Genotype', 'Sex', 'Cage'].includes(item))) return null
    if (typeof value.preset_name !== 'string' || typeof value.selected_preset_id !== 'string' || typeof value.use_seed !== 'boolean') return null
    if (!value.locked_exit_arms || typeof value.locked_exit_arms !== 'object' || Object.values(value.locked_exit_arms).some(item => !Number.isInteger(item))) return null
    return value as YmazeDraft
  } catch {
    return null
  }
}

function readSavedRun(): SavedRun | null {
  try {
    const value = localStorage.getItem(REVIEW_KEY)
    if (!value) return null
    const parsed: unknown = JSON.parse(value)
    return isSavedRun(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readCustomPresets(): ProtocolPreset[] {
  try {
    const value = localStorage.getItem(PRESET_KEY)
    if (!value) return []
    const parsed = JSON.parse(value)
    return Array.isArray(parsed)
      ? parsed.filter((preset) => typeof preset?.id === 'string' && typeof preset?.name === 'string')
      : []
  } catch {
    return []
  }
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

function tableCsv(table: DayTable): string {
  return [table.header, ...table.rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (character === '"' && line[index + 1] === '"' && quoted) {
      cell += '"'
      index += 1
    } else if (character === '"') {
      quoted = !quoted
    } else if (character === ',' && !quoted) {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += character
    }
  }
  cells.push(cell.trim())
  return cells
}

function isSavedRun(value: unknown): value is SavedRun {
  if (!value || typeof value !== 'object') return false
  const run = value as Partial<SavedRun>
  const schedule = run.schedule
  if (run.format !== 'easylab-ymaze-run' || run.version !== 1 ||
    typeof run.input_text !== 'string' || typeof run.use_example !== 'boolean' ||
    typeof run.reviewed !== 'boolean' || !schedule ||
    !Number.isInteger(schedule.seed) || !Array.isArray(schedule.animals) ||
    !Array.isArray(schedule.day_tables) || schedule.day_tables.length === 0 ||
    !schedule.settings || !schedule.locked_exit_arms) {
    return false
  }
  return schedule.day_tables.every((table) =>
      Array.isArray(table.header) && Array.isArray(table.rows) &&
      table.rows.every((row) => Array.isArray(row) && row.length === table.header.length),
    )
}

function settingsMatchPreset(settings: ScheduleSettings, preset: ProtocolPreset | undefined): boolean {
  if (!preset) return false
  return settings.learning_days === preset.learning_days &&
    settings.reversal_days === preset.reversal_days &&
    settings.trials_per_day === preset.trials_per_day &&
    settings.max_consecutive_repeats === preset.max_consecutive_repeats &&
    [...settings.balance_by].sort().join(',') === [...preset.balance_by].sort().join(',')
}

const EXAMPLE_DATA = exampleAnimals.trim()

const inputGridIssues = (errors: string[]): PasteGridIssue[] => errors.flatMap(message => {
  const match = /^Line (\d+):/.exec(message)
  return match ? [{ row: Number(match[1]) - 1, col: 0, message }] : []
})
const resolveApiBase = () => {
  if (typeof window === 'undefined') return undefined
  const params = new URLSearchParams(window.location.search)
  const queryBase = params.get('apiBase') ?? undefined
  const injected = (window as Window & { __EASYLAB_API__?: string }).__EASYLAB_API__
  const candidate = injected ?? queryBase ?? import.meta.env.VITE_API_BASE ?? import.meta.env.VITE_API_URL
  if (!candidate) return undefined
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) && parsed.port === '18523') {
      return parsed.origin
    }
  } catch {
    return undefined
  }
  return undefined
}

const API_BASE =
  resolveApiBase() ??
  'http://127.0.0.1:18523'

function App() {
  const [folderMode] = useState(folderSessionAtStartup)
  const [startupDraft] = useState(readYmazeDraft)
  const [restoredRun] = useState(readSavedRun)
  const [customPresets, setCustomPresets] = useState(readCustomPresets)
  const [animalText, setAnimalText] = useState(startupDraft?.input_text ?? restoredRun?.input_text ?? '')
  const [learningDays, setLearningDays] = useState(startupDraft?.learning_days ?? restoredRun?.schedule.settings.learning_days ?? DEFAULT_PRESET.learning_days)
  const [reversalDays, setReversalDays] = useState(startupDraft?.reversal_days ?? restoredRun?.schedule.settings.reversal_days ?? DEFAULT_PRESET.reversal_days)
  const [trialsPerDay, setTrialsPerDay] = useState(startupDraft?.trials_per_day ?? restoredRun?.schedule.settings.trials_per_day ?? DEFAULT_PRESET.trials_per_day)
  const [balanceBy, setBalanceBy] = useState<BalanceField[]>(startupDraft?.balance_by ?? restoredRun?.schedule.settings.balance_by ?? DEFAULT_PRESET.balance_by)
  const [maxConsecutiveRepeats, setMaxConsecutiveRepeats] = useState(startupDraft?.max_consecutive_repeats ?? restoredRun?.schedule.settings.max_consecutive_repeats ?? DEFAULT_PRESET.max_consecutive_repeats)
  const [presetName, setPresetName] = useState(startupDraft?.preset_name ?? restoredRun?.schedule.preset_name ?? DEFAULT_PRESET.name)
  const [selectedPresetId, setSelectedPresetId] = useState(() => {
    if (startupDraft) return startupDraft.selected_preset_id
    if (!restoredRun) return DEFAULT_PRESET.id
    if (restoredRun.schedule.preset_name === DEFAULT_PRESET.name) return DEFAULT_PRESET.id
    return customPresets.find((preset) => preset.name === restoredRun.schedule.preset_name)?.id ?? ''
  })
  const [presetToSave, setPresetToSave] = useState('')
  const [lockedExitArms, setLockedExitArms] = useState<Record<string, number>>(startupDraft?.locked_exit_arms ?? restoredRun?.schedule.locked_exit_arms ?? {})
  const [useExampleData, setUseExampleData] = useState(startupDraft?.use_example ?? restoredRun?.use_example ?? false)
  const [useSeed, setUseSeed] = useState(startupDraft?.use_seed ?? (restoredRun?.requested_seed !== null && restoredRun?.requested_seed !== undefined))
  const [seed, setSeed] = useState(startupDraft?.seed ?? restoredRun?.requested_seed ?? 42)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [scheduleData, setScheduleData] = useState<ScheduleData | null>(restoredRun?.schedule ?? null)
  const [isReviewed, setIsReviewed] = useState(restoredRun?.reviewed ?? false)
  const [selectedDay, setSelectedDay] = useState(0)
  const [workspaceView, setWorkspaceView] = useState<'schedule' | 'assignments' | 'balance'>('schedule')
  const [selectedAnimalId, setSelectedAnimalId] = useState('')

  const draft = useMemo<YmazeDraft>(() => ({
    version: 1,
    input_text: useExampleData ? EXAMPLE_DATA : animalText,
    use_example: useExampleData,
    learning_days: learningDays,
    reversal_days: reversalDays,
    trials_per_day: trialsPerDay,
    balance_by: balanceBy,
    max_consecutive_repeats: maxConsecutiveRepeats,
    preset_name: presetName,
    selected_preset_id: selectedPresetId,
    locked_exit_arms: lockedExitArms,
    use_seed: useSeed,
    seed,
  }), [animalText, balanceBy, learningDays, lockedExitArms, maxConsecutiveRepeats, presetName, reversalDays, seed, selectedPresetId, trialsPerDay, useExampleData, useSeed])
  const draftRef = useRef(draft)
  draftRef.current = draft

  useEffect(() => {
    if (!folderMode) return
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
  }, [draft, folderMode])

  useEffect(() => {
    if (!folderMode) return
    const target = window as typeof window & { __easyLabCommitEdits?: () => void }
    const commit = () => localStorage.setItem(DRAFT_KEY, JSON.stringify(draftRef.current))
    target.__easyLabCommitEdits = commit
    return () => {
      if (target.__easyLabCommitEdits === commit) delete target.__easyLabCommitEdits
    }
  }, [folderMode])

  useEffect(() => {
    if (useExampleData) {
      setAnimalText(EXAMPLE_DATA)
    }
  }, [useExampleData])

  const parseAnimals = (text: string): { animals: AnimalInput[]; errors: string[] } => {
    const lines = text.trim().split('\n').filter(l => l.trim())
    const animals: AnimalInput[] = []
    const errors: string[] = []
    const seenIds = new Set<string>()

    lines.forEach((line, idx) => {
      if (line.toLowerCase().includes('animalid') && line.toLowerCase().includes('sex')) return

      const parts = line.includes('\t')
        ? line.split('\t').map((part) => part.trim())
        : line.includes(',')
          ? splitCsvLine(line)
          : line.trim().split(/\s{2,}/).map((part) => part.trim())

      if (parts.length < 5 || parts.slice(0, 5).some((part) => !part)) {
        errors.push(`Line ${idx + 1}: enter AnimalID, Tag, Sex, Genotype and Cage.`)
        return
      }

      const animal = {
        AnimalID: parts[0].trim(),
        Tag: parts[1],
        Sex: parts[2],
        Genotype: parts[3],
        Cage: parts[parts.length - 1]
      }
      if (seenIds.has(animal.AnimalID)) {
        errors.push(`Line ${idx + 1}: AnimalID ${animal.AnimalID} is duplicated.`)
        return
      }
      seenIds.add(animal.AnimalID)
      animals.push(animal)
    })

    return { animals, errors }
  }

  const sourceText = useExampleData ? EXAMPLE_DATA : animalText
  const parsedInput = parseAnimals(sourceText)
  const animalInputIssues = useMemo(() => inputGridIssues(parsedInput.errors), [parsedInput.errors])
  const customSelectedPreset = customPresets.find((preset) => preset.id === selectedPresetId)
  const currentLockMap = Object.fromEntries(
    Object.entries(lockedExitArms).filter(([animalId]) => parsedInput.animals.some((animal) => animal.AnimalID === animalId)),
  )
  const currentSettings: ScheduleSettings = {
    learning_days: learningDays,
    reversal_days: reversalDays,
    trials_per_day: trialsPerDay,
    balance_by: balanceBy,
    max_consecutive_repeats: maxConsecutiveRepeats,
  }
  const selectedPreset = selectedPresetId === DEFAULT_PRESET.id ? DEFAULT_PRESET : customSelectedPreset
  const settingsMatchSelectedPreset = settingsMatchPreset(currentSettings, selectedPreset)
  const runMatchesCurrentInputs = Boolean(
    scheduleData &&
    parsedInput.errors.length === 0 &&
    JSON.stringify(scheduleData.animals) === JSON.stringify(parsedInput.animals) &&
    JSON.stringify(scheduleData.settings) === JSON.stringify(currentSettings) &&
    JSON.stringify(scheduleData.locked_exit_arms) === JSON.stringify(currentLockMap) &&
    scheduleData.preset_name === presetName &&
    scheduleData.use_example === useExampleData &&
    scheduleData.requested_seed === (useSeed ? seed : null),
  )
  const reviewIsCurrent = isReviewed && runMatchesCurrentInputs
  const allocationGroups = useMemo(() => {
    if (!scheduleData) return []
    const groups = new Map<string, { label: string; count: number; arms: Record<number, number> }>()
    for (const animal of scheduleData.animals) {
      const fields = scheduleData.settings.balance_by
      const label = fields.length ? fields.map((field) => `${field}: ${animal[field]}`).join(' · ') : 'Full cohort'
      const group = groups.get(label) ?? { label, count: 0, arms: { 1: 0, 2: 0, 3: 0 } }
      const arm = scheduleData.exit_arm_map[animal.AnimalID]
      group.count += 1
      if (arm) group.arms[arm] += 1
      groups.set(label, group)
    }
    return Array.from(groups.values())
  }, [scheduleData])
  const totalArmCounts = useMemo(() => {
    const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 }
    if (scheduleData) {
      Object.values(scheduleData.exit_arm_map).forEach((arm) => { counts[arm] += 1 })
    }
    return counts
  }, [scheduleData])
  const csvHasFormulaLikeText = scheduleData?.animals.some((animal) =>
    Object.values(animal).some((value) => /^[=+\-@]/.test(value)),
  ) ?? false

  const handleGenerate = async () => {
    const { animals, errors } = parsedInput
    if (animals.length === 0) {
      setError(errors[0] || 'Please paste animal data first')
      return
    }
    if (errors.length) {
      setError(errors.join('\n'))
      return
    }

    if (learningDays <= 0 || reversalDays < 0 || trialsPerDay <= 0) {
      setError('Learning days and trials must be > 0; reversal days must be ≥ 0.')
      return
    }

    setLoading(true)
    setError(null)

    try {
      const request = {
        animals,
        learning_days: learningDays,
        reversal_days: reversalDays,
        trials_per_day: trialsPerDay,
        balance_by: balanceBy,
        max_consecutive_repeats: maxConsecutiveRepeats,
        locked_exit_arms: currentLockMap,
        preset_name: presetName,
        seed: useSeed ? seed : null,
        use_example: false,
        source_is_example: useExampleData,
      }

      const response = await fetch(`${API_BASE}/generate-schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request)
      })

      if (!response.ok) {
        const msg = await response.text()
        throw new Error(msg || 'Failed to generate schedule')
      }

      const data = await response.json()
      setScheduleData(data)
      setIsReviewed(false)
      setSelectedDay(0)
      setSelectedAnimalId(String(data.day_tables[0]?.rows[0]?.[0] ?? ''))
      setWorkspaceView('schedule')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred')
    } finally {
      setLoading(false)
    }
  }

  const handleCopyOutput = () => {
    if (!scheduleData) return

    let output = `Y-Maze Schedule\nPreset: ${scheduleData.preset_name}\nSeed: ${scheduleData.seed}\nBalance within: ${scheduleData.settings.balance_by.join(', ') || 'Full cohort'}\nMaximum consecutive repeats: ${scheduleData.settings.max_consecutive_repeats}\nReviewed: ${reviewIsCurrent ? 'Yes' : 'No'}\n\n`

    // Add exit arm map
    output += 'Exit Arm Assignments:\n'
    Object.entries(scheduleData.exit_arm_map).forEach(([id, arm]) => {
      output += `${id}: Arm ${arm}\n`
    })
    output += '\n'

    // Add each day's schedule
    scheduleData.day_tables.forEach(table => {
      output += `Day ${table.day} (${table.type}):\n`
      output += table.header.join('\t') + '\n'
      table.rows.forEach(row => {
        output += row.join('\t') + '\n'
      })
      output += '\n'
    })

    navigator.clipboard.writeText(output)
    alert('Schedule copied to clipboard!')
  }

  const handleExportExcel = async () => {
    if (!scheduleData || !reviewIsCurrent) return
    try {
      const response = await fetch(`${API_BASE}/export-reviewed-excel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(scheduleData)
      })

      if (!response.ok) {
        const msg = await response.text()
        throw new Error(msg || 'Failed to export schedule')
      }

      const blob = await response.blob()
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'ymaze_reviewed_schedule.xlsx'
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed')
    }
  }

  const handleExportCSVs = () => {
    if (!scheduleData || !reviewIsCurrent) return

    scheduleData.day_tables.forEach(table => {
      const blob = new Blob([tableCsv(table)], { type: 'text/csv;charset=utf-8' })
      const url = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `Day${table.day}_${table.type}.csv`
      document.body.appendChild(a)
      a.click()
      window.URL.revokeObjectURL(url)
      document.body.removeChild(a)
    })

    alert(`Exported ${scheduleData.day_tables.length} CSV files!`)
  }

  const handleExportCombinedCSV = () => {
    if (!scheduleData || !reviewIsCurrent) return

    const csv: string[] = []

    scheduleData.day_tables.forEach((table, idx) => {
      if (idx > 0) csv.push('') // blank line between days
      csv.push(csvCell(`Day ${table.day} (${table.type})`))
      csv.push(...tableCsv(table).split('\r\n'))
    })

    const blob = new Blob([csv.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const url = window.URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'ymaze_schedule_combined.csv'
    document.body.appendChild(a)
    a.click()
    window.URL.revokeObjectURL(url)
    document.body.removeChild(a)
  }

  const handleSavePreset = () => {
    const name = presetToSave.trim()
    if (!name) {
      setError('Enter a name for this protocol preset.')
      return
    }
    const preset: ProtocolPreset = {
      id: `custom-${Date.now()}`,
      name,
      ...currentSettings,
    }
    const nextPresets = [...customPresets.filter((item) => item.name.toLowerCase() !== name.toLowerCase()), preset]
    try {
      localStorage.setItem(PRESET_KEY, JSON.stringify(nextPresets))
    } catch {
      setError('This browser could not save local protocol presets.')
      return
    }
    setCustomPresets(nextPresets)
    setPresetName(name)
    setSelectedPresetId(preset.id)
    setPresetToSave('')
  }

  const applyPreset = (preset: ProtocolPreset) => {
    setSelectedPresetId(preset.id)
    setPresetName(preset.name)
    setLearningDays(preset.learning_days)
    setReversalDays(preset.reversal_days)
    setTrialsPerDay(preset.trials_per_day)
    setBalanceBy(preset.balance_by)
    setMaxConsecutiveRepeats(preset.max_consecutive_repeats)
  }

  const createSavedRun = (reviewed: boolean): SavedRun | null => {
    if (!scheduleData) return null
    return {
      format: 'easylab-ymaze-run',
      version: 1,
      saved_at: new Date().toISOString(),
      input_text: useExampleData ? EXAMPLE_DATA : animalText,
      use_example: scheduleData.use_example,
      requested_seed: useSeed ? seed : null,
      schedule: scheduleData,
      reviewed,
    }
  }

  const handleReviewAndLock = () => {
    if (!scheduleData || !runMatchesCurrentInputs) return
    const savedRun = createSavedRun(true)
    if (!savedRun) return
    try {
      localStorage.setItem(REVIEW_KEY, JSON.stringify(savedRun))
      setIsReviewed(true)
      setError(null)
    } catch {
      setIsReviewed(true)
      setError('This browser could not save the reviewed run. Download the run package to keep a copy.')
    }
  }

  const handleDownloadPackage = () => {
    if (!scheduleData || !reviewIsCurrent) return
    const savedRun = createSavedRun(true)
    if (!savedRun) return
    const blob = new Blob([JSON.stringify(savedRun, null, 2)], { type: 'application/json' })
    const url = window.URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `ymaze-${scheduleData.preset_name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-seed-${scheduleData.seed}.easylab-ymaze.json`
    anchor.click()
    window.URL.revokeObjectURL(url)
  }

  const handleOpenPackage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const value: unknown = JSON.parse(await file.text())
      if (!isSavedRun(value)) {
        throw new Error('This file is not a supported Y-maze run package.')
      }
      const savedRun = value
      setScheduleData(savedRun.schedule)
      setIsReviewed(savedRun.reviewed)
      setSelectedDay(0)
      setSelectedAnimalId(String(savedRun.schedule.day_tables[0]?.rows[0]?.[0] ?? ''))
      setWorkspaceView('schedule')
      setAnimalText(savedRun.input_text)
      setUseExampleData(savedRun.use_example)
      setLearningDays(savedRun.schedule.settings.learning_days)
      setReversalDays(savedRun.schedule.settings.reversal_days)
      setTrialsPerDay(savedRun.schedule.settings.trials_per_day)
      setBalanceBy(savedRun.schedule.settings.balance_by)
      setMaxConsecutiveRepeats(savedRun.schedule.settings.max_consecutive_repeats)
      setLockedExitArms(savedRun.schedule.locked_exit_arms)
      setPresetName(savedRun.schedule.preset_name)
      setUseSeed(savedRun.requested_seed !== null)
      setSeed(savedRun.requested_seed ?? savedRun.schedule.seed)
      setSelectedDay(0)
      setError(null)
      if (savedRun.reviewed) {
        try {
          localStorage.setItem(REVIEW_KEY, JSON.stringify(savedRun))
        } catch {
          setError('Run opened. The browser could not save a local copy.')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this run package.')
    }
  }

  const currentTable = scheduleData?.day_tables?.[selectedDay]
  const hasSchedule = Boolean(scheduleData)
  const currentDayIds = currentTable?.rows.map(row => String(row[0])) ?? []
  const activeAnimalId = currentDayIds.includes(selectedAnimalId) ? selectedAnimalId : currentDayIds[0] ?? ''
  const activeAnimal = scheduleData?.animals.find(animal => animal.AnimalID === activeAnimalId)
  const activeExitArm = scheduleData?.exit_arm_map[activeAnimalId]
  const statusLabel = loading ? 'Generating' : !hasSchedule ? 'Waiting' : reviewIsCurrent ? 'Reviewed' : 'Needs review'
  const statusClass = loading || !hasSchedule || (hasSchedule && !reviewIsCurrent) ? 'warning' : 'success'
  const tutorialSteps: TutorialStep[] = [
    {
      selector: '[data-testid="ymaze-use-example-toggle"]',
      title: 'Use example data toggle',
      description: 'Enable this for a quick end-to-end demo dataset.',
    },
    {
      selector: '[data-testid="ymaze-animal-input"]',
      title: 'Load animal data',
      description: 'Paste tabular animal data or load the bundled example first.',
      details: [
        'Expected fields: AnimalID, Tag, Sex, Genotype, Cage.',
      ],
    },
    {
      selector: '[data-testid="ymaze-settings-section"]',
      title: 'Configure schedule settings',
      description: 'Choose a named protocol, set days and trials, balance factors, repeat limits and locked exit arms.',
    },
    {
      selector: '[data-testid="ymaze-learning-days-input"]',
      title: 'Learning days',
      description: 'Number of acquisition-learning days to generate.',
    },
    {
      selector: '[data-testid="ymaze-reversal-days-input"]',
      title: 'Reversal days',
      description: 'Number of reversal-learning days after acquisition.',
    },
    {
      selector: '[data-testid="ymaze-trials-input"]',
      title: 'Trials per day',
      description: 'Controls schedule table width and trial repetition count.',
    },
    {
      selector: '[data-testid="ymaze-seed-toggle"]',
      title: 'Random seed option',
      description: 'Each schedule records a seed. Set one here to reproduce the same assignments and trial order.',
    },
    {
      selector: '[data-testid="generate-btn"]',
      title: 'Generate schedule',
      description: 'Build randomized schedules once the input sheet and settings are ready.',
    },
    {
      selector: '[data-testid="ymaze-export-excel-btn"]',
      title: 'Export outputs',
      description: 'Download the final workbook or CSV variants after generation.',
    },
    {
      selector: '[data-testid="ymaze-results-panel"]',
      title: 'Review day tables',
      description: 'Inspect exit-arm mapping and day-by-day schedules before export.',
    },
  ]

  return (
    <div className="app-bg ymaze-app">
      <header className="panel">
        <div className="lab-head">
          <div>
            <p className="eyebrow">Y‑Maze Randomizer</p>
            <h2 className="tool-heading">Plan a maze schedule</h2>
            <p className="muted">Set learning and reversal days, inspect each animal, then review before export.</p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={`status-chip ${statusClass}`}>{statusLabel}</span>
            <span className="pill soft">
              <Calendar className="icon" aria-hidden="true" />
              {learningDays + reversalDays} days planned
            </span>
            <span className="pill">
              <FlaskConical className="icon" aria-hidden="true" />
              Lab-ready exports
            </span>
              <button onClick={handleGenerate} disabled={loading || parsedInput.errors.length > 0} data-testid="generate-btn" className="accent" type="button">
                {loading ? 'Generating…' : hasSchedule ? 'Update schedule' : 'Review schedule'}
              </button>
          </div>
        </div>
      </header>

      {error && (
        <div className="panel" role="alert">
          <div className="lab-head">
            <div>
              <p className="eyebrow">Alert</p>
              <h2>Error</h2>
              <p className="muted" style={{ whiteSpace: 'pre-wrap' }}>{error}</p>
            </div>
            <button onClick={() => setError(null)} className="ghost">Dismiss</button>
          </div>
        </div>
      )}

      <div className="app-shell">
        <aside className="panel sidebar">
          <div className="lab-head">
            <div>
              <p className="eyebrow">Inputs</p>
              <h2>Animal Intake</h2>
              <p className="muted">Paste tab- or space-separated: AnimalID Tag Sex Genotype … Cage (last).</p>
            </div>
            <button
              onClick={() => {
                setUseExampleData(true)
                setAnimalText(EXAMPLE_DATA)
              }}
              className="pill soft"
              type="button"
            >
              <RefreshCw className="icon" aria-hidden="true" />
              Sample
            </button>
          </div>

          <div className="sidebar-section">
            <div className="section-title">Animal Data</div>
            <div className="chip-row">
              <label className="pill soft">
                <input
                  type="checkbox"
                  checked={useExampleData}
                  onChange={(e) => setUseExampleData(e.target.checked)}
                  data-testid="ymaze-use-example-toggle"
                />
                <span>Use Example Data</span>
              </label>
              <button
                onClick={() => {
                  setUseExampleData(true)
                  setAnimalText(EXAMPLE_DATA)
                }}
                className="pill"
                type="button"
              >
                Reload Sample
              </button>
            </div>

            <div
              data-testid="ymaze-animal-input"
              data-grid-value={useExampleData ? EXAMPLE_DATA : animalText}
            >
              <PasteGrid
                id="ymaze-animal-input-grid"
                label="Animal records"
                value={useExampleData ? EXAMPLE_DATA : animalText}
                onChange={(value) => {
                  setUseExampleData(false)
                  setAnimalText(value)
                }}
                issues={animalInputIssues}
                placeholder={'AnimalID\tTag\tSex\tGenotype\tCage'}
                minColumns={5}
              />
            </div>
          </div>

          <div className="sidebar-section" data-testid="ymaze-settings-section">
            <div className="section-title">Schedule Settings</div>
            <label className="field">
              <span className="eyebrow">Protocol preset</span>
              <select
                value={selectedPresetId || 'custom'}
                onChange={(event) => {
                  const nextId = event.target.value
                  if (nextId === DEFAULT_PRESET.id) applyPreset(DEFAULT_PRESET)
                  else if (nextId === 'custom') {
                    setSelectedPresetId('')
                    setPresetName('Custom protocol')
                  } else {
                    const preset = customPresets.find((item) => item.id === nextId)
                    if (preset) applyPreset(preset)
                  }
                }}
                data-testid="ymaze-preset-select"
              >
                <option value={DEFAULT_PRESET.id}>{DEFAULT_PRESET.name}</option>
                {customPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
                <option value="custom">Custom settings</option>
              </select>
            </label>
            <p className="muted tiny">
              {!selectedPresetId
                ? 'Custom protocol settings.'
                : settingsMatchSelectedPreset
                  ? `Using ${selectedPreset?.name}.`
                  : `Settings differ from ${selectedPreset?.name ?? 'the selected preset'}.`}
            </p>
            <button
              onClick={() => {
                applyPreset(DEFAULT_PRESET)
                setLockedExitArms({})
                setUseSeed(false)
                setSeed(42)
              }}
              className="ghost"
              type="button"
              data-testid="ymaze-reset-settings-btn"
            >
              Reset settings and locks
            </button>
            <div className="template-row">
              <label className="field">
                <span className="eyebrow">Learning Days</span>
                <input
                  type="number"
                  min="0"
                  value={learningDays}
                  onChange={(e) => setLearningDays(parseInt(e.target.value) || 0)}
                  data-testid="ymaze-learning-days-input"
                />
              </label>

              <label className="field">
                <span className="eyebrow">Reversal Days</span>
                <input
                  type="number"
                  min="0"
                  value={reversalDays}
                  onChange={(e) => setReversalDays(parseInt(e.target.value) || 0)}
                  data-testid="ymaze-reversal-days-input"
                />
              </label>

              <label className="field">
                <span className="eyebrow">Trials/Day</span>
                <input
                  type="number"
                  min="1"
                  value={trialsPerDay}
                  onChange={(e) => setTrialsPerDay(parseInt(e.target.value) || 1)}
                  data-testid="ymaze-trials-input"
                />
              </label>
              <label className="field">
                <span className="eyebrow">Maximum repeats</span>
                <input
                  type="number"
                  min="1"
                  max="8"
                  value={maxConsecutiveRepeats}
                  onChange={(e) => setMaxConsecutiveRepeats(parseInt(e.target.value) || 1)}
                  data-testid="ymaze-max-repeats-input"
                />
              </label>
            </div>

            <fieldset className="sidebar-section" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="section-title">Balance arms within</legend>
              <div className="chip-row">
                {(['Genotype', 'Sex', 'Cage'] as BalanceField[]).map((field) => (
                  <label className="pill soft" key={field}>
                    <input
                      type="checkbox"
                      checked={balanceBy.includes(field)}
                      onChange={(event) => setBalanceBy((current) => event.target.checked
                        ? [...current, field]
                        : current.filter((item) => item !== field))}
                      data-testid={`ymaze-balance-${field.toLowerCase()}`}
                    />
                    <span>{field}</span>
                  </label>
                ))}
              </div>
              <p className="muted tiny">Arm totals stay as even as locks allow. These fields define subgroups within which assignments are spread.</p>
            </fieldset>

            <div className="field-row">
              <label className="pill soft">
                <input
                  type="checkbox"
                  checked={useSeed}
                  onChange={(e) => setUseSeed(e.target.checked)}
                  data-testid="ymaze-seed-toggle"
                />
                <span>Set a fixed seed</span>
              </label>
              {useSeed && (
                <label className="field">
                  <span className="eyebrow">Seed</span>
                  <input
                    type="number"
                    value={seed}
                    onChange={(e) => setSeed(parseInt(e.target.value) || 0)}
                    data-testid="ymaze-seed-input"
                  />
                </label>
              )}
            </div>
            <p className="muted tiny">Every generated schedule records its seed. Leave this off to generate one automatically.</p>

            {parsedInput.animals.length > 0 && (
              <div className="sidebar-section">
                <div className="section-title">Lock learning exit arms</div>
                <p className="muted tiny">Choose an arm for animals that must keep that assignment. Others are balanced automatically.</p>
                <div className="lock-list">
                  {parsedInput.animals.map((animal) => (
                    <label className={`field-row ${lockedExitArms[animal.AnimalID] ? 'arm-locked' : ''}`} key={animal.AnimalID}>
                      <span className="mono">{animal.AnimalID}</span>
                      <select
                        aria-label={`Lock exit arm for ${animal.AnimalID}`}
                        value={lockedExitArms[animal.AnimalID] ?? ''}
                        onChange={(event) => setLockedExitArms((current) => {
                          const next = { ...current }
                          if (event.target.value) next[animal.AnimalID] = Number(event.target.value)
                          else delete next[animal.AnimalID]
                          return next
                        })}
                      >
                        <option value="">Automatic</option>
                        <option value="1">Arm 1</option>
                        <option value="2">Arm 2</option>
                        <option value="3">Arm 3</option>
                      </select>
                    </label>
                  ))}
                </div>
              </div>
            )}

            <div className="field-row preset-save-row">
              <label className="field">
                <span className="eyebrow">Preset name</span>
                <input
                  value={presetToSave}
                  onChange={(event) => setPresetToSave(event.target.value)}
                  placeholder="e.g. 8-trial pilot"
                  data-testid="ymaze-preset-name-input"
                />
              </label>
              <button onClick={handleSavePreset} className="ghost" type="button" data-testid="ymaze-save-preset-btn">Save preset</button>
            </div>
          </div>

          <div className="sidebar-section">
            <div className="section-title">Actions</div>
            <div className="edit-actions">
              <GuidedTutorial
                steps={tutorialSteps}
                startLabel="Tutorial"
              />
              {hasSchedule && (
                <button onClick={handleCopyOutput} className="ghost" type="button">
                  <Clipboard className="icon" aria-hidden="true" />
                  Copy Output
                </button>
              )}
              {hasSchedule && (
                <>
                  <button
                    onClick={handleReviewAndLock}
                    disabled={!runMatchesCurrentInputs || reviewIsCurrent}
                    className="accent"
                    type="button"
                    data-testid="ymaze-review-lock-btn"
                  >
                    {reviewIsCurrent ? 'Reviewed and locked' : 'Review and lock schedule'}
                  </button>
                  {!runMatchesCurrentInputs && (
                    <p className="muted tiny" role="status">Inputs changed. Generate again to review these settings.</p>
                  )}
                  <button onClick={handleDownloadPackage} disabled={!reviewIsCurrent} className="ghost" type="button" data-testid="ymaze-download-package-btn">
                    <Download className="icon" aria-hidden="true" />
                    Save run package
                  </button>
                </>
              )}
              <label className="ghost package-open">
                Open saved run
                <input type="file" accept=".json,.easylab-ymaze.json,application/json" onChange={handleOpenPackage} aria-label="Open saved Y-maze run package" />
              </label>
            </div>

            {hasSchedule && (
              <div className="template-row">
                <button onClick={handleExportCSVs} disabled={!reviewIsCurrent} className="ghost" type="button">
                  <Shuffle className="icon" aria-hidden="true" />
                  CSV/Day
                </button>
                <button onClick={handleExportCombinedCSV} disabled={!reviewIsCurrent} className="ghost" type="button">
                  <Shuffle className="icon" aria-hidden="true" />
                  CSV Combined
                </button>
                <button onClick={handleExportExcel} disabled={!reviewIsCurrent} className="ghost" type="button" data-testid="ymaze-export-excel-btn">
                  <Download className="icon" aria-hidden="true" />
                  Excel
                </button>
              </div>
            )}
            {reviewIsCurrent && csvHasFormulaLikeText && (
              <p className="muted tiny" role="note">
                CSV keeps the exact values. In Excel or another spreadsheet, import columns as text if a value starts with =, +, - or @.
              </p>
            )}
          </div>

          <div className="sidebar-section">
            <div className="section-title">Sheet Helper</div>
            <div className="link-panel">
              <div className="field">
                <span className="muted tiny">Send this prompt to ChatGPT, Gemini, or Grok; paste the returned CSV/TSV above.</span>
              </div>
              <div className="edit-actions">
                <a href="https://chat.openai.com/" target="_blank" rel="noreferrer" className="pill soft">ChatGPT</a>
                <a href="https://gemini.google.com/app" target="_blank" rel="noreferrer" className="pill soft">Gemini</a>
                <a href="https://grok.com/" target="_blank" rel="noreferrer" className="pill soft">Grok</a>
              </div>
              <pre className="data-textarea" aria-label="Formatting prompt">
                Convert to CSV with headers: AnimalID, Tag, Sex, Genotype, Cage. Normalize Sex to M/F, trim whitespace, keep cage text. Keep all rows, no invented data. Output CSV only.
              </pre>
            </div>
          </div>
        </aside>

        <section className="panel editor" data-testid="ymaze-results-panel">
          <div className="editor-header">
            <div className="title-row">
              <h1>Generated Schedule</h1>
              <span className={`status-chip ${hasSchedule ? 'success' : 'warning'}`}>
                {hasSchedule ? 'Ready' : 'Waiting'}
              </span>
            </div>
            {hasSchedule && scheduleData && (
              <div className="chip-row">
                <span className="pill soft">{scheduleData.day_tables.length} days</span>
                <span className="pill">{Object.keys(scheduleData.exit_arm_map).length} animals</span>
                <span className="pill soft" data-testid="ymaze-schedule-seed">Seed {scheduleData.seed}</span>
                <span className={`status-chip ${reviewIsCurrent ? 'success' : 'warning'}`}>
                  {reviewIsCurrent ? 'Reviewed and locked' : 'Review required'}
                </span>
              </div>
            )}
          </div>

          <div className="editor-body">
            {!hasSchedule && (
              <div className="empty ymaze-empty">
                <p className="eyebrow">Start a new run</p>
                <h2>Plan the learning and reversal days</h2>
                <p className="muted">Load an animal list and choose a protocol. The generated schedule stays editable until you review and lock it.</p>
                <button className="ghost" type="button" onClick={() => { setUseExampleData(true); setAnimalText(EXAMPLE_DATA) }}>Load example cohort</button>
              </div>
            )}

            {hasSchedule && scheduleData && (
              <>
                {!runMatchesCurrentInputs && (
                  <div className="review-notice" role="status">
                    <strong>This schedule uses earlier inputs.</strong> Generate again to apply current changes. Exports are disabled until you review the current schedule.
                  </div>
                )}
                <nav className="schedule-view-tabs" role="tablist" aria-label="Schedule workspace">
                  {([['schedule', 'Schedule'], ['assignments', 'Assignments'], ['balance', 'Balance & rules']] as const).map(([view, label]) => (
                    <button key={view} type="button" role="tab" aria-selected={workspaceView === view} className={'schedule-view-tab' + (workspaceView === view ? ' active' : '')} onClick={() => setWorkspaceView(view)}>{label}</button>
                  ))}
                </nav>

                {workspaceView === 'schedule' && <>
                  <div className="protocol-progress" aria-label="Protocol day selection">
                    <div className="protocol-phase-labels">
                      <span>Learning · {scheduleData.settings.learning_days} days</span>
                      {scheduleData.settings.reversal_days > 0 && <span>Reversal · {scheduleData.settings.reversal_days} days</span>}
                    </div>
                    <div className="day-timeline">
                      {scheduleData.day_tables.map((table, idx) => (
                        <button key={table.type + '-' + table.day} type="button" className={'day-step ' + table.type.toLowerCase() + (selectedDay === idx ? ' selected' : '')} aria-pressed={selectedDay === idx} onClick={() => setSelectedDay(idx)}>
                          <strong>Day {table.day}</strong><span>{table.type}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {currentTable && <div className="ymaze-workbench">
                    <section className="today-card schedule-table-card">
                      <div className="today-head">
                        <div><p className="eyebrow">{currentTable.type} phase</p><h2>Day {currentTable.day} schedule</h2><p className="muted tiny">{currentTable.rows.length} animals · {currentTable.header.length - 6} trials each</p></div>
                        <span className="pill soft">Seed {scheduleData.seed}</span>
                      </div>
                      <div className="table-wrap">
                        <table data-testid="ymaze-day-table">
                          <thead><tr>{currentTable.header.map((col, idx) => <th key={idx}>{col}</th>)}</tr></thead>
                          <tbody>
                            {currentTable.rows.map((row, rowIdx) => {
                              const animalId = String(row[0])
                              const locked = currentTable.type === 'Learning' && scheduleData.locked_exit_arms[animalId] === Number(row[5])
                              return <tr key={rowIdx} data-selected={activeAnimalId === animalId} data-locked={locked}>
                                {row.map((cell, cellIdx) => <td key={cellIdx}>{cellIdx === 0
                                  ? <button className="schedule-animal-select" type="button" aria-pressed={activeAnimalId === animalId} onClick={() => setSelectedAnimalId(animalId)}><code>{cell}</code></button>
                                  : <><code>{cell}</code>{cellIdx === 5 && locked && <span className="locked-marker"> · Locked</span>}</>}</td>)}
                              </tr>
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>

                    <aside className="today-card arm-inspector" aria-label="Selected animal assignment">
                      <div className="inspector-heading">
                        <div><p className="eyebrow">Selected animal</p><h2>{activeAnimalId || 'No animal selected'}</h2></div>
                        {activeExitArm && <span className="status-chip success">{scheduleData.locked_exit_arms[activeAnimalId] ? 'Locked' : 'Automatic'}</span>}
                      </div>
                      <svg className="ymaze-diagram" viewBox="0 0 240 210" role="img" aria-label={activeExitArm ? 'Y maze, Arm ' + activeExitArm + ' highlighted' : 'Y maze diagram'}>
                        <path className={'maze-arm' + (activeExitArm === 1 ? ' selected-arm' : '')} d="M120 108 L48 36" />
                        <path className={'maze-arm' + (activeExitArm === 2 ? ' selected-arm' : '')} d="M120 108 L120 196" />
                        <path className={'maze-arm' + (activeExitArm === 3 ? ' selected-arm' : '')} d="M120 108 L192 36" />
                        <circle cx="120" cy="108" r="8" className="maze-center" />
                        <text x="45" y="27">1</text><text x="120" y="207">2</text><text x="195" y="27">3</text>
                      </svg>
                      {activeAnimal && <div className="animal-metadata"><span>{activeAnimal.Sex || 'Sex not recorded'}</span><span>{activeAnimal.Genotype || 'Genotype not recorded'}</span><span>{activeAnimal.Cage || 'Cage not recorded'}</span></div>}
                      <div className="exit-assignment"><span className="eyebrow">Learning exit arm</span><strong>{activeExitArm ? 'Arm ' + activeExitArm : 'Not assigned'}</strong></div>
                      <label className="field quick-arm-lock"><span className="eyebrow">Lock this assignment</span><select aria-label={'Lock learning exit arm for ' + activeAnimalId} value={scheduleData.locked_exit_arms[activeAnimalId] ?? ''} onChange={(event) => setLockedExitArms(current => { const next = { ...current }; if (event.target.value) next[activeAnimalId] = Number(event.target.value); else delete next[activeAnimalId]; return next })}><option value="">Automatic</option><option value="1">Arm 1</option><option value="2">Arm 2</option><option value="3">Arm 3</option></select></label>
                      <p className="muted tiny">Changing a lock means the schedule must be generated and reviewed again.</p>
                    </aside>
                  </div>}

                  {currentTable && <div className="schedule-statistics">
                    <div><span className="eyebrow">Animals</span><strong>{currentTable.rows.length}</strong></div>
                    <div><span className="eyebrow">Trials per animal</span><strong>{currentTable.header.length - 6}</strong></div>
                    <div><span className="eyebrow">Protocol length</span><strong>{scheduleData.day_tables.length} days</strong></div>
                  </div>}
                </>}

                {workspaceView === 'assignments' && <section className="today-card assignment-view">
                  <div className="today-head"><div><p className="eyebrow">Learning phase</p><h2>Exit arm assignments</h2><p className="muted tiny">Each animal keeps its assigned learning exit. Locks are shown in the table.</p></div><span className="pill soft">{Object.keys(scheduleData.exit_arm_map).length} animals</span></div>
                  <div className="table-wrap"><table data-testid="ymaze-assignment-table"><thead><tr><th>Animal ID</th><th>Exit arm</th><th>Assignment</th></tr></thead><tbody>
                    {Object.entries(scheduleData.exit_arm_map).map(([id, arm]) => <tr key={id} data-selected={activeAnimalId === id} onClick={() => { setSelectedAnimalId(id); setWorkspaceView('schedule') }}><td><button className="schedule-animal-select" type="button" onClick={event => { event.stopPropagation(); setSelectedAnimalId(id); setWorkspaceView('schedule') }}><code>{id}</code></button></td><td>Arm {arm}</td><td>{scheduleData.locked_exit_arms[id] === arm ? 'Locked' : 'Automatic'}</td></tr>)}
                  </tbody></table></div>
                  <div className="arm-counts" aria-label="Learning exit arm counts">{[1,2,3].map(arm => <div className="arm-count-card" key={arm}><span className="eyebrow">Arm {arm}</span><strong>{totalArmCounts[arm]}</strong><span className="muted tiny">animals</span></div>)}</div>
                  <p className="muted tiny">Assignments are spread across {scheduleData.settings.balance_by.length ? scheduleData.settings.balance_by.join(', ').toLowerCase() : 'the full cohort'} subgroups. Locks can prevent equal totals.</p>
                </section>}

                {workspaceView === 'balance' && <section className="today-card balance-view">
                  <div className="today-head"><div><p className="eyebrow">Randomization record</p><h2>Protocol and balance</h2></div><span className="pill soft">Seed {scheduleData.seed}</span></div>
                  <p className="muted">{scheduleData.preset_name} · maximum {scheduleData.settings.max_consecutive_repeats} consecutive starts on the same arm.</p>
                  <p className="muted">During learning, each animal’s first trial avoids its assigned exit arm. During reversal, each animal’s daily exit arm is one of the other two arms, and its first trial avoids the original learning exit arm.</p>
                  {Object.keys(scheduleData.locked_exit_arms).length > 0 && <p className="muted">{Object.keys(scheduleData.locked_exit_arms).length} learning exit assignment(s) were locked before generation.</p>}
                  <div className="arm-counts" aria-label="Learning exit arm counts">{[1,2,3].map(arm => <div className="arm-count-card" key={arm}><span className="eyebrow">Arm {arm}</span><strong>{totalArmCounts[arm]}</strong><span className="muted tiny">animals</span></div>)}</div>
                  {allocationGroups.length > 1 && <div className="table-wrap"><table><thead><tr><th>Subgroup</th><th>Animals</th><th>Arm 1</th><th>Arm 2</th><th>Arm 3</th></tr></thead><tbody>{allocationGroups.map(group => <tr key={group.label}><td>{group.label}</td><td>{group.count}</td><td>{group.arms[1]}</td><td>{group.arms[2]}</td><td>{group.arms[3]}</td></tr>)}</tbody></table></div>}
                </section>}
              </>
            )}
          </div>
        </section>
      </div>

      <footer className="signature" data-testid="signature">
        <span className="sig-primary">Made by Meghamsh Teja Konda</span>
        <span className="sig-dot" aria-hidden="true" />
        <a className="sig-link" href="mailto:meghamshteja555@gmail.com">
          meghamshteja555@gmail.com
        </a>
      </footer>
    </div>
  )
}

export default App
