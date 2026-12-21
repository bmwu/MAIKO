/** Locale bundles for the agent-preset hero chip, header label, and management section. */

import { guideEn, guideJa, guideEs, guideFr, guideDe, guideRu, guidePt, guideZh, type PresetGuideKey } from './guide-locales.ts'

/** Locale keys these surfaces render. */
export type AgentPresetSettingsKey =
  | PresetGuideKey
  | 'builtInGroup'
  | 'customGroup'
  | 'seatHint'
  | 'headerHint'
  | 'panel'
  | 'panelIntro'
  | 'cliHeading'
  | 'cliIntro'
  | 'cliDescription'
  | 'cliManageNamed'
  | 'memoryHeading'
  | 'memoryIntro'
  | 'memoryDescription'
  | 'memoryManage'
  | 'memoryProvider'
  | 'skillsHeading'
  | 'skillsIntro'
  | 'skillsSearchLabel'
  | 'skillsSearchPlaceholder'
  | 'skillsLoading'
  | 'skillsNoSession'
  | 'skillsEmpty'
  | 'skillsEmptySearch'
  | 'skillsFailed'
  | 'skillsRetry'
  | 'skillsUserOnly'
  | 'skillsModelAvailable'
  | 'skillsOpen'
  | 'teamHeading'
  | 'teamIntro'
  | 'teamNoSession'
  | 'teamChild'
  | 'teamManaged'
  | 'teamOpen'
  | 'teamLoading'
  | 'teamEnabledDescription'
  | 'teamDisabledDescription'
  | 'teamOn'
  | 'teamOff'
  | 'teamPending'
  | 'teamActive'
  | 'teamCompleted'
  | 'teamFailed'
  | 'runtimeHeading'
  | 'runtimeIntro'
  | 'runtimeNoSession'
  | 'runtimeLoading'
  | 'runtimeFailed'
  | 'runtimeRetry'
  | 'runtimeUnresolved'
  | 'runtimeRoutable'
  | 'runtimeUnroutable'
  | 'runtimeChecking'
  | 'runtimeReasoning'
  | 'runtimeCatalogSummary'
  | 'runtimeProviderFailures'
  | 'runtimeOpen'
  | 'nav'
  | 'sectionIntro'
  | 'setDefault'
  | 'view'
  | 'presetStandardName'
  | 'presetStandardDescription'
  | 'presetPtcName'
  | 'presetPtcDescription'
  | 'presetMinimalName'
  | 'presetMinimalDescription'
  | 'presetCordisName'
  | 'presetCordisDescription'
  | 'inUse'
  | 'noDescription'
  | 'brokenBadge'
  | 'switchRefused'
  | 'standardUnavailable'
  | 'close'
  | 'creatorDraft'
  | 'createPlugin'
  | 'createPluginDescription'
  | 'createPluginChecking'
  | 'createPluginUnavailable'
  | 'createPluginMissing'

/** English copy. */
export const en: Record<AgentPresetSettingsKey, string> = {
  ...guideEn,
  builtInGroup: 'Built-in', customGroup: 'Custom',
  sectionIntro: 'Choose the agent’s tools and how it works. Use Standard mode for everyday tasks, or Creator mode to add capabilities to DSH.',

  seatHint: 'Choose the agent preset for your new task',
  headerHint: 'The agent preset chosen when this task started',
  panel: 'AI',
  panelIntro: 'Manage agent presets, memory and AI CLIs. View skills, teams and runtime details for the current conversation.',
  cliHeading: 'AI CLIs',
  cliIntro: 'Delegate independent tasks to Claude Code or Codex. MAIKO uses their native authentication and settings.',
  cliDescription: 'Runs one task in a fresh isolated CLI session and returns its answer to the current agent.',
  cliManageNamed: 'Manage {name}',
  memoryHeading: 'Memory',
  memoryIntro: 'Carry project decisions and working context across sessions without copying them into every prompt.',
  memoryDescription: 'Recalls relevant project memory before a turn, then retains completed conversations and maintains searchable knowledge pages.',
  memoryManage: 'Manage memory',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills available to the selected conversation. Type / in chat to invoke one; open its source here when the provider exposes a SKILL.md file.',
  skillsSearchLabel: 'Search Skills',
  skillsSearchPlaceholder: 'Search Skills',
  skillsLoading: 'Loading the selected conversation’s Skills…',
  skillsNoSession: 'Select a conversation to inspect its Skills.',
  skillsEmpty: 'This conversation exposes no user-invocable Skills.',
  skillsEmptySearch: 'No Skills match this search.',
  skillsFailed: 'Could not load Skills: {message}',
  skillsRetry: 'Retry',
  skillsUserOnly: 'User only',
  skillsModelAvailable: 'Agent available',
  skillsOpen: 'Open source',
  teamHeading: 'Agent Teams',
  teamIntro: 'Team mode belongs to the selected root conversation. Members use Subagents and coordinate through the shared task board.',
  teamNoSession: 'Select a conversation to inspect its Team mode.',
  teamChild: 'This is a child conversation. Team mode is managed by its root conversation.',
  teamManaged: 'Root-managed',
  teamOpen: 'Open conversation',
  teamLoading: 'Loading the selected conversation’s Team state…',
  teamEnabledDescription: 'Team mode is on. Use the conversation’s model menu for settings and its Session panel for members and tasks.',
  teamDisabledDescription: 'Team mode is off. Enable it from the conversation’s model menu when a task benefits from coordinated agents.',
  teamOn: 'On',
  teamOff: 'Off',
  teamPending: 'Pending',
  teamActive: 'In progress',
  teamCompleted: 'Completed',
  teamFailed: 'Task board warning: {message}',
  runtimeHeading: 'Runtime',
  runtimeIntro: 'The selected conversation’s actual model route and current Host catalog. Change models from the conversation’s model menu.',
  runtimeNoSession: 'Select a conversation to inspect its runtime.',
  runtimeLoading: 'Loading the selected conversation’s runtime…',
  runtimeFailed: 'Could not load runtime: {message}',
  runtimeRetry: 'Retry',
  runtimeUnresolved: 'Model route not resolved yet',
  runtimeRoutable: 'Available',
  runtimeUnroutable: 'Unavailable',
  runtimeChecking: 'Checking',
  runtimeReasoning: 'Reasoning: {effort}',
  runtimeCatalogSummary: '{providers} providers · {models} models available on this Host',
  runtimeProviderFailures: '{count} provider catalogs failed',
  runtimeOpen: 'Open conversation',
  nav: 'Agent presets',

  setDefault: 'Set as new task default',
  view: 'View configuration',

  presetStandardName: 'Standard mode',
  presetStandardDescription:
    'Work with code, files, and information. Suitable for most tasks, with search, editing, terminal commands, and other tools available as needed.',
  presetPtcName: 'PTC mode',
  presetPtcDescription:
    'Includes all Standard mode capabilities. Better suited to tasks that call tools in batches and then filter, organize, deduplicate, count, or summarize the results.',
  presetMinimalName: 'Minimal mode',
  presetMinimalDescription:
    'The agent uses a terminal and image reading, with context compaction. Useful for testing and comparing its basic performance.',
  presetCordisName: 'Creator mode',
  presetCordisDescription:
    'Customize DSH through conversation. Let the agent write plugins that add features or UI, or combine tools and prompts to create your own mode.',

  inUse: 'New task default',

  noDescription: 'No description.',
  brokenBadge: 'Failed to load',

  switchRefused: 'Could not switch to {name}: {reason}',
  standardUnavailable: 'Standard mode is unavailable. Restore it or choose another available mode.',

  close: 'Close',

  creatorDraft: 'Let the agent help me create a preset',
  createPlugin: 'Let the agent create a plugin',
  createPluginDescription: 'Enter Creator mode and make your own DSH plugin',
  createPluginChecking: 'Checking whether Creator mode is available',
  createPluginUnavailable: 'Temporarily unavailable. Reopen this menu to retry',
  createPluginMissing: 'Creator mode is not included in this configuration',

}

/** Simplified Chinese copy. */
export const zh: Record<AgentPresetSettingsKey, string> = {
  ...guideZh,
  builtInGroup: '内置', customGroup: '自定义',
  sectionIntro: '选择 Agent 的工具和工作方式。日常任务用「标准模式」，扩展 DSH 的能力用「创造模式」。',

  seatHint: '选择新任务使用的 Agent 预设',
  headerHint: '本任务的 Agent 预设，在任务开始时确定',
  panel: 'AI',
  panelIntro: '管理智能体预设、记忆和 AI CLI，查看当前会话的技能、小队和运行时。',
  cliHeading: 'AI CLI',
  cliIntro: '把独立任务委派给 Claude Code 或 Codex。MAIKO 沿用它们的原生认证和设置。',
  cliDescription: '在全新隔离的 CLI 会话中运行单个任务，并把答案返回给当前智能体。',
  cliManageNamed: '管理 {name}',
  memoryHeading: '记忆',
  memoryIntro: '跨会话延续项目决策与工作上下文，无需把全部历史反复塞进提示词。',
  memoryDescription: '每轮前召回相关项目记忆，完成后留存对话，并维护可检索的知识页面。',
  memoryManage: '管理记忆',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: '当前会话实际可用的 Skills。在对话中输入 / 即可调用；Provider 提供 SKILL.md 时，可在这里打开源码。',
  skillsSearchLabel: '搜索 Skills',
  skillsSearchPlaceholder: '搜索 Skills',
  skillsLoading: '正在读取当前会话的 Skills…',
  skillsNoSession: '选择一个会话后查看它的 Skills。',
  skillsEmpty: '当前会话没有可由用户调用的 Skills。',
  skillsEmptySearch: '没有匹配的 Skills。',
  skillsFailed: 'Skills 读取失败：{message}',
  skillsRetry: '重试',
  skillsUserOnly: '仅用户调用',
  skillsModelAvailable: 'Agent 可用',
  skillsOpen: '打开源码',
  teamHeading: '智能体小队',
  teamIntro: '小队模式属于当前选中的根会话；成员沿用子智能体，协作进度记录在共享任务板中。',
  teamNoSession: '选择一个会话后查看它的小队模式。',
  teamChild: '这是子会话，小队模式由它的根会话管理。',
  teamManaged: '根会话管理',
  teamOpen: '打开会话',
  teamLoading: '正在读取当前会话的小队状态…',
  teamEnabledDescription: '小队模式已开启。设置在会话的模型菜单中，成员和任务在会话侧栏中。',
  teamDisabledDescription: '小队模式未开启。需要多个智能体协作时，可在会话的模型菜单中开启。',
  teamOn: '已开启',
  teamOff: '未开启',
  teamPending: '待处理',
  teamActive: '进行中',
  teamCompleted: '已完成',
  teamFailed: '任务板警告：{message}',
  runtimeHeading: '运行时',
  runtimeIntro: '当前会话实际使用的模型路由和本机可用目录；模型切换仍在会话的模型菜单中完成。',
  runtimeNoSession: '选择一个会话后查看它的运行时。',
  runtimeLoading: '正在读取当前会话的运行时…',
  runtimeFailed: '运行时读取失败：{message}',
  runtimeRetry: '重试',
  runtimeUnresolved: '模型路由尚未确定',
  runtimeRoutable: '可用',
  runtimeUnroutable: '不可用',
  runtimeChecking: '检查中',
  runtimeReasoning: '推理强度：{effort}',
  runtimeCatalogSummary: '本机可用 {providers} 个 Provider、{models} 个模型',
  runtimeProviderFailures: '{count} 个 Provider 目录读取失败',
  runtimeOpen: '打开会话',
  nav: 'Agent 预设',

  setDefault: '设为新任务默认',
  view: '查看配置',

  presetStandardName: '标准模式',
  presetStandardDescription: '处理代码、文件和资料，适合大多数任务。Agent 会按需使用检索、编辑和终端等工具。',
  presetPtcName: 'PTC 模式',
  presetPtcDescription: '包含标准模式的所有能力，更适合批量调用工具，并对结果进行筛选、整理、去重、统计或汇总的任务。',
  presetMinimalName: '极简模式',
  presetMinimalDescription: 'Agent 使用终端和图片读取工具，并支持上下文压缩，适合测试和对比其基础表现。',
  presetCordisName: '创造模式',
  presetCordisDescription: '用对话定制 DSH：让 Agent 编写插件，添加新功能或界面；也能组合工具和提示词，创建自己的模式。',

  inUse: '新任务默认',

  noDescription: '暂无描述。',
  brokenBadge: '加载失败',

  switchRefused: '无法切换到「{name}」：{reason}',
  standardUnavailable: '标准模式不可用，请恢复该模式或选择其他可用模式。',

  close: '关闭',

  creatorDraft: '让 Agent 帮我创建预设模式',
  createPlugin: '让 Agent 创建插件',
  createPluginDescription: '进入创造模式，制作属于你的 DSH 插件',
  createPluginChecking: '正在确认创造模式是否可用',
  createPluginUnavailable: '暂时不可用，请重新打开菜单重试',
  createPluginMissing: '当前配置未提供创造模式',

}

// The resolution itself is the shared fold in `dsh-agent-preset-registry/display`,
// re-exported here so every surface in this plugin reads one path; the
// Settings plugin list inlines the same fold over this plugin's dictionaries.
export { isBuiltInPreset, presetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/display'
export type { PresetDisplaySource, PresetDisplayText } from '@deepseek-ai/dsh-agent-preset-registry/types'

/** Japanese copy, checked against the English keys. */
export const ja = {
  ...guideJa,
  'builtInGroup': '組み込み',
  'customGroup': 'カスタム',
  'sectionIntro': 'エージェントのツールと動作を選択します。日々のタスクには標準モードを、DSH に機能を追加するにはクリエイターモードを使用してください。',
  'seatHint': '新しいタスクで使用するエージェントプリセットを選択',
  'headerHint': 'このタスクの開始時に選択されたエージェントプリセット',
  'panel': 'AI',
  'panelIntro': 'エージェントのプリセット、メモリ、AI CLI を管理し、現在の会話のスキル、チーム、ランタイムを確認します。',
  'cliHeading': 'AI CLI',
  'cliIntro': '独立したタスクを Claude Code または Codex に委任します。MAIKO はネイティブの認証と設定を使用します。',
  'cliDescription': '新しい分離された CLI セッションで 1 つのタスクを実行し、回答を現在のエージェントに返します。',
  'cliManageNamed': '{name} を管理',
  'memoryHeading': 'メモリ',
  'memoryIntro': '履歴全体を毎回プロンプトに入れず、プロジェクトの決定と作業コンテキストをセッション間で引き継ぎます。',
  'memoryDescription': '各ターンの前に関連する記憶を想起し、完了した会話を保持して検索可能な知識ページを維持します。',
  'memoryManage': 'メモリを管理',
  'memoryProvider': 'Hindsight',
  'skillsHeading': 'Skills',
  'skillsIntro': '選択中の会話で利用できる Skills です。チャットで / を入力して呼び出し、Provider が SKILL.md を公開している場合はここでソースを開けます。',
  'skillsSearchLabel': 'Skills を検索',
  'skillsSearchPlaceholder': 'Skills を検索',
  'skillsLoading': '選択中の会話の Skills を読み込み中…',
  'skillsNoSession': '会話を選択して Skills を確認してください。',
  'skillsEmpty': 'この会話にはユーザーが呼び出せる Skills がありません。',
  'skillsEmptySearch': '検索に一致する Skills はありません。',
  'skillsFailed': 'Skills を読み込めませんでした: {message}',
  'skillsRetry': '再試行',
  'skillsUserOnly': 'ユーザーのみ',
  'skillsModelAvailable': 'エージェント利用可',
  'skillsOpen': 'ソースを開く',
  'teamHeading': 'エージェントチーム',
  'teamIntro': 'チームモードは選択中のルート会話に属します。メンバーはサブエージェントを使用し、共有タスクボードで連携します。',
  'teamNoSession': '会話を選択してチームモードを確認してください。',
  'teamChild': 'これは子会話です。チームモードはルート会話で管理されます。',
  'teamManaged': 'ルートで管理',
  'teamOpen': '会話を開く',
  'teamLoading': '選択中の会話のチーム状態を読み込み中…',
  'teamEnabledDescription': 'チームモードは有効です。設定は会話のモデルメニュー、メンバーとタスクはセッションパネルにあります。',
  'teamDisabledDescription': 'チームモードは無効です。複数エージェントの連携が必要な場合は、会話のモデルメニューで有効にしてください。',
  'teamOn': '有効',
  'teamOff': '無効',
  'teamPending': '保留',
  'teamActive': '進行中',
  'teamCompleted': '完了',
  'teamFailed': 'タスクボードの警告: {message}',
  'runtimeHeading': 'ランタイム',
  'runtimeIntro': '選択中の会話が実際に使用するモデル経路と、このホストのモデル一覧です。モデルの変更は会話のモデルメニューで行います。',
  'runtimeNoSession': '会話を選択してランタイムを確認してください。',
  'runtimeLoading': '選択中の会話のランタイムを読み込み中…',
  'runtimeFailed': 'ランタイムを読み込めませんでした: {message}',
  'runtimeRetry': '再試行',
  'runtimeUnresolved': 'モデル経路はまだ確定していません',
  'runtimeRoutable': '利用可能',
  'runtimeUnroutable': '利用不可',
  'runtimeChecking': '確認中',
  'runtimeReasoning': '推論強度: {effort}',
  'runtimeCatalogSummary': 'このホストで {providers} Provider、{models} モデルが利用可能',
  'runtimeProviderFailures': '{count} Provider の一覧取得に失敗',
  'runtimeOpen': '会話を開く',
  'nav': 'エージェントプリセット',
  'setDefault': '新しいタスクの既定に設定',
  'view': '設定を表示',
  'presetStandardName': '標準モード',
  'presetStandardDescription': 'コード、ファイル、情報を扱います。検索、編集、ターミナルコマンドなどのツールを必要に応じて利用でき、ほとんどのタスクに適しています。',
  'presetPtcName': 'PTC モード',
  'presetPtcDescription': '標準モードのすべての機能を含みます。ツールを一括で呼び出し、その結果を絞り込み、整理、重複排除、集計、要約するタスクに適しています。',
  'presetMinimalName': '最小モード',
  'presetMinimalDescription': 'エージェントはターミナルと画像読み取りを使用し、コンテキスト圧縮にも対応します。基本的な性能のテストや比較に役立ちます。',
  'presetCordisName': 'クリエイターモード',
  'presetCordisDescription': '会話を通じて DSH をカスタマイズします。機能や UI を追加するプラグインをエージェントに書かせたり、ツールとプロンプトを組み合わせて独自のモードを作成したりできます。',
  'inUse': '新しいタスクの既定',
  'noDescription': '説明はありません。',
  'brokenBadge': '読み込みに失敗',
  'switchRefused': '{name} に切り替えられませんでした: {reason}',
  'standardUnavailable': '標準モードは利用できません。復元するか、利用可能な別のモードを選択してください。',
  'close': '閉じる',
  'creatorDraft': 'エージェントにプリセット作成を手伝ってもらう',
  'createPlugin': 'エージェントにプラグインを作成してもらう',
  'createPluginDescription': 'クリエイターモードに入り、独自の DSH プラグインを作成',
  'createPluginChecking': 'クリエイターモードが利用可能か確認中',
  'createPluginUnavailable': '一時的に利用できません。このメニューを開き直して再試行してください',
  'createPluginMissing': 'この構成にはクリエイターモードが含まれていません',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  ...guideEs,
  builtInGroup: 'Incorporado', customGroup: 'personalizado',
  sectionIntro: 'Elija las herramientas del agente y cómo funciona. Utilice el modo Estándar para las tareas diarias o el modo Creador para agregar capacidades a DSH.',

  seatHint: 'Elija el agente preestablecido para su nueva tarea',
  headerHint: 'El agente preestablecido elegido cuando comenzó esta tarea',
  panel: 'AI',
  panelIntro: 'Gestiona los ajustes de agentes, la memoria y las CLI de IA. Consulta las habilidades, el equipo y el entorno de ejecución de esta conversación.',
  cliHeading: 'CLI de IA',
  cliIntro: 'Delegue tareas independientes a Claude Code o Codex. MAIKO usa su autenticación y configuración nativas.',
  cliDescription: 'Ejecuta una tarea en una sesión de CLI nueva y aislada y devuelve la respuesta al agente actual.',
  cliManageNamed: 'Gestionar {name}',
  memoryHeading: 'Memoria',
  memoryIntro: 'Conserve decisiones y contexto del proyecto entre sesiones sin copiar todo el historial en cada indicación.',
  memoryDescription: 'Recupera la memoria relevante antes de cada turno, conserva conversaciones terminadas y mantiene páginas de conocimiento consultables.',
  memoryManage: 'Gestionar memoria',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills disponibles para la conversación seleccionada. Escriba / en el chat para invocar una; abra aquí su fuente cuando el proveedor exponga un archivo SKILL.md.',
  skillsSearchLabel: 'Buscar Skills',
  skillsSearchPlaceholder: 'Buscar Skills',
  skillsLoading: 'Cargando los Skills de la conversación seleccionada…',
  skillsNoSession: 'Seleccione una conversación para inspeccionar sus Skills.',
  skillsEmpty: 'Esta conversación no expone Skills invocables por el usuario.',
  skillsEmptySearch: 'Ningún Skill coincide con esta búsqueda.',
  skillsFailed: 'No se pudieron cargar los Skills: {message}',
  skillsRetry: 'Reintentar',
  skillsUserOnly: 'Solo usuario',
  skillsModelAvailable: 'Disponible para el agente',
  skillsOpen: 'Abrir fuente',
  teamHeading: 'Equipos de agentes',
  teamIntro: 'El modo de equipo pertenece a la conversación raíz seleccionada. Los miembros usan subagentes y se coordinan mediante el tablero compartido.',
  teamNoSession: 'Selecciona una conversación para consultar su modo de equipo.',
  teamChild: 'Esta es una conversación secundaria. El modo de equipo se administra desde la conversación raíz.',
  teamManaged: 'Gestionado por la raíz',
  teamOpen: 'Abrir conversación',
  teamLoading: 'Cargando el estado del equipo de la conversación seleccionada…',
  teamEnabledDescription: 'El modo de equipo está activo. Los ajustes están en el menú de modelo; los miembros y tareas, en el panel de sesión.',
  teamDisabledDescription: 'El modo de equipo está desactivado. Actívalo en el menú de modelo cuando una tarea necesite agentes coordinados.',
  teamOn: 'Activo',
  teamOff: 'Desactivado',
  teamPending: 'Pendientes',
  teamActive: 'En curso',
  teamCompleted: 'Completadas',
  teamFailed: 'Aviso del tablero: {message}',
  runtimeHeading: 'Entorno de ejecución',
  runtimeIntro: 'La ruta de modelo real de la conversación seleccionada y el catálogo de este Host. Cambie el modelo desde el menú de la conversación.',
  runtimeNoSession: 'Seleccione una conversación para consultar su entorno de ejecución.',
  runtimeLoading: 'Cargando el entorno de ejecución de la conversación seleccionada…',
  runtimeFailed: 'No se pudo cargar el entorno de ejecución: {message}',
  runtimeRetry: 'Reintentar',
  runtimeUnresolved: 'La ruta del modelo aún no está resuelta',
  runtimeRoutable: 'Disponible',
  runtimeUnroutable: 'No disponible',
  runtimeChecking: 'Comprobando',
  runtimeReasoning: 'Razonamiento: {effort}',
  runtimeCatalogSummary: '{providers} Providers · {models} modelos disponibles en este Host',
  runtimeProviderFailures: 'Fallaron {count} catálogos de Provider',
  runtimeOpen: 'Abrir conversación',
  nav: 'Ajustes preestablecidos del agente',

  setDefault: 'Establecer como nueva tarea predeterminada',
  view: 'Ver configuración',

  presetStandardName: 'Modo estándar',
  presetStandardDescription:
    'Trabaje con código, archivos e información. Adecuado para la mayoría de las tareas, con búsqueda, edición, comandos de terminal y otras herramientas disponibles según sea necesario.',
  presetPtcName: 'Modo PTC',
  presetPtcDescription:
    'Incluye todas las capacidades del modo Estándar. Más adecuado para tareas que llaman a herramientas en lotes y luego filtran, organizan, deduplican, cuentan o resumen los resultados.',
  presetMinimalName: 'modo mínimo',
  presetMinimalDescription:
    'El agente utiliza un terminal y lectura de imágenes, con compactación de contexto. Útil para probar y comparar su rendimiento básico.',
  presetCordisName: 'Modo creador',
  presetCordisDescription:
    'Personaliza DSH a través de la conversación. Deje que el agente escriba complementos que agreguen funciones o interfaz de usuario, o combine herramientas e indicaciones para crear su propio modo.',

  inUse: 'Nueva tarea predeterminada',

  noDescription: 'Sin descripción.',
  brokenBadge: 'No se pudo cargar',

  switchRefused: 'No se pudo cambiar a {name}: {reason}',
  standardUnavailable: 'El modo estándar no está disponible. Restáuralo o elige otro modo disponible.',

  close: 'Cerrar',

  creatorDraft: 'Deja que el agente me ayude a crear un preset',
  createPlugin: 'Deje que el agente cree un complemento',
  createPluginDescription: 'Ingrese al modo Creador y cree su propio complemento DSH',
  createPluginChecking: 'Comprobando si el modo Creador está disponible',
  createPluginUnavailable: 'Temporalmente no disponible. Vuelve a abrir este menú para volver a intentarlo.',
  createPluginMissing: 'El modo creador no está incluido en esta configuración.',

} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  ...guideFr,
  builtInGroup: 'Intégré', customGroup: 'Personnalisé',
  sectionIntro: 'Choisissez les outils de l’agent et son fonctionnement. Utilisez le mode Standard pour les tâches quotidiennes ou le mode Créateur pour ajouter des fonctionnalités à DSH.',

  seatHint: "Choisissez le préréglage d'agent pour votre nouvelle tâche",
  headerHint: "Le préréglage d'agent choisi au démarrage de cette tâche",
  panel: 'AI',
  panelIntro: 'Gérez les préréglages des agents, la mémoire et les CLI d’IA. Consultez les compétences, l’équipe et l’environnement de la conversation.',
  cliHeading: 'CLI d’IA',
  cliIntro: 'Déléguez des tâches indépendantes à Claude Code ou Codex. MAIKO utilise leur authentification et leurs paramètres natifs.',
  cliDescription: 'Exécute une tâche dans une nouvelle session CLI isolée et renvoie sa réponse à l’agent actuel.',
  cliManageNamed: 'Gérer {name}',
  memoryHeading: 'Mémoire',
  memoryIntro: 'Conservez les décisions et le contexte du projet entre les sessions sans recopier tout l’historique dans chaque invite.',
  memoryDescription: 'Rappelle la mémoire pertinente avant chaque tour, conserve les conversations terminées et maintient des pages de connaissances consultables.',
  memoryManage: 'Gérer la mémoire',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills disponibles pour la conversation sélectionnée. Saisissez / dans le chat pour en appeler un ; ouvrez sa source ici lorsque le fournisseur expose un fichier SKILL.md.',
  skillsSearchLabel: 'Rechercher des Skills',
  skillsSearchPlaceholder: 'Rechercher des Skills',
  skillsLoading: 'Chargement des Skills de la conversation sélectionnée…',
  skillsNoSession: 'Sélectionnez une conversation pour inspecter ses Skills.',
  skillsEmpty: 'Cette conversation n’expose aucun Skill invocable par l’utilisateur.',
  skillsEmptySearch: 'Aucun Skill ne correspond à cette recherche.',
  skillsFailed: 'Impossible de charger les Skills : {message}',
  skillsRetry: 'Réessayer',
  skillsUserOnly: 'Utilisateur uniquement',
  skillsModelAvailable: 'Disponible pour l’agent',
  skillsOpen: 'Ouvrir la source',
  teamHeading: 'Équipes d’agents',
  teamIntro: 'Le mode équipe appartient à la conversation racine sélectionnée. Les membres utilisent des sous-agents et le tableau de tâches partagé.',
  teamNoSession: 'Sélectionnez une conversation pour consulter son mode équipe.',
  teamChild: 'Il s’agit d’une conversation enfant. Le mode équipe est géré par sa conversation racine.',
  teamManaged: 'Géré par la racine',
  teamOpen: 'Ouvrir la conversation',
  teamLoading: 'Chargement de l’état de l’équipe de la conversation sélectionnée…',
  teamEnabledDescription: 'Le mode équipe est actif. Les réglages sont dans le menu du modèle, les membres et tâches dans le panneau de session.',
  teamDisabledDescription: 'Le mode équipe est désactivé. Activez-le dans le menu du modèle lorsqu’une tâche nécessite plusieurs agents coordonnés.',
  teamOn: 'Actif',
  teamOff: 'Inactif',
  teamPending: 'En attente',
  teamActive: 'En cours',
  teamCompleted: 'Terminées',
  teamFailed: 'Avertissement du tableau : {message}',
  runtimeHeading: 'Environnement d’exécution',
  runtimeIntro: 'La route de modèle réelle de la conversation sélectionnée et le catalogue de cet hôte. Changez de modèle depuis le menu de la conversation.',
  runtimeNoSession: 'Sélectionnez une conversation pour consulter son environnement d’exécution.',
  runtimeLoading: 'Chargement de l’environnement d’exécution de la conversation sélectionnée…',
  runtimeFailed: 'Impossible de charger l’environnement d’exécution : {message}',
  runtimeRetry: 'Réessayer',
  runtimeUnresolved: 'La route du modèle n’est pas encore résolue',
  runtimeRoutable: 'Disponible',
  runtimeUnroutable: 'Indisponible',
  runtimeChecking: 'Vérification',
  runtimeReasoning: 'Raisonnement : {effort}',
  runtimeCatalogSummary: '{providers} Providers · {models} modèles disponibles sur cet hôte',
  runtimeProviderFailures: 'Échec de {count} catalogues de Provider',
  runtimeOpen: 'Ouvrir la conversation',
  nav: "Préréglages d'agent",

  setDefault: 'Définir comme nouvelle tâche par défaut',
  view: 'Afficher la configuration',

  presetStandardName: 'Mode standard',
  presetStandardDescription:
    'Travaillez avec du code, des fichiers et des informations. Convient à la plupart des tâches, avec recherche, édition, commandes de terminal et autres outils disponibles selon les besoins.',
  presetPtcName: 'Mode PTC',
  presetPtcDescription:
    'Inclut toutes les fonctionnalités du mode Standard. Mieux adapté aux tâches qui appellent des outils par lots, puis filtrent, organisent, dédupliquent, comptent ou résument les résultats.',
  presetMinimalName: 'Mode minimal',
  presetMinimalDescription:
    "L'agent utilise un terminal et une lecture d'image, avec compactage du contexte. Utile pour tester et comparer ses performances de base.",
  presetCordisName: 'Mode Créateur',
  presetCordisDescription:
    "Personnalisez DSH via la conversation. Laissez l'agent écrire des plugins qui ajoutent des fonctionnalités ou une interface utilisateur, ou combinez des outils et des invites pour créer votre propre mode.",

  inUse: 'Nouvelle tâche par défaut',

  noDescription: 'Aucune description.',
  brokenBadge: 'Échec du chargement',

  switchRefused: 'Impossible de passer à {name} : {reason}',
  standardUnavailable: "Le mode standard n'est pas disponible. Restaurez-le ou choisissez un autre mode disponible.",

  close: 'Fermer',

  creatorDraft: "Laissez l'agent m'aider à créer un préréglage",
  createPlugin: "Laissez l'agent créer un plugin",
  createPluginDescription: 'Entrez en mode Créateur et créez votre propre plugin DSH',
  createPluginChecking: 'Vérifier si le mode Créateur est disponible',
  createPluginUnavailable: 'Temporairement indisponible. Rouvrez ce menu pour réessayer',
  createPluginMissing: "Le mode Créateur n'est pas inclus dans cette configuration",

} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  ...guideDe,
  builtInGroup: 'Eingebaut', customGroup: 'Benutzerdefiniert',
  sectionIntro: 'Wählen Sie die Tools des Agenten und deren Funktionsweise aus. Verwenden Sie den Standardmodus für alltägliche Aufgaben oder den Creator-Modus, um DSH Funktionen hinzuzufügen.',

  seatHint: 'Wählen Sie die Agentenvoreinstellung für Ihre neue Aufgabe',
  headerHint: 'Die Agentenvoreinstellung, die beim Start dieser Aufgabe ausgewählt wurde',
  panel: 'AI',
  panelIntro: 'Agentenvoreinstellungen, Speicher und KI-CLIs verwalten und Skills, Team und Laufzeit der aktuellen Unterhaltung ansehen.',
  cliHeading: 'KI-CLIs',
  cliIntro: 'Delegieren Sie unabhängige Aufgaben an Claude Code oder Codex. MAIKO verwendet deren native Authentifizierung und Einstellungen.',
  cliDescription: 'Führt eine Aufgabe in einer neuen isolierten CLI-Sitzung aus und gibt die Antwort an den aktuellen Agenten zurück.',
  cliManageNamed: '{name} verwalten',
  memoryHeading: 'Speicher',
  memoryIntro: 'Projektentscheidungen und Arbeitskontext sitzungsübergreifend beibehalten, ohne den gesamten Verlauf in jede Eingabe zu kopieren.',
  memoryDescription: 'Ruft vor jedem Durchlauf relevante Projekterinnerungen ab, speichert abgeschlossene Unterhaltungen und pflegt durchsuchbare Wissensseiten.',
  memoryManage: 'Speicher verwalten',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills der ausgewählten Unterhaltung. Geben Sie / im Chat ein, um einen Skill aufzurufen; öffnen Sie hier dessen Quelle, wenn der Anbieter eine SKILL.md-Datei bereitstellt.',
  skillsSearchLabel: 'Skills suchen',
  skillsSearchPlaceholder: 'Skills suchen',
  skillsLoading: 'Skills der ausgewählten Unterhaltung werden geladen…',
  skillsNoSession: 'Wählen Sie eine Unterhaltung aus, um ihre Skills zu prüfen.',
  skillsEmpty: 'Diese Unterhaltung stellt keine vom Benutzer aufrufbaren Skills bereit.',
  skillsEmptySearch: 'Keine Skills entsprechen dieser Suche.',
  skillsFailed: 'Skills konnten nicht geladen werden: {message}',
  skillsRetry: 'Erneut versuchen',
  skillsUserOnly: 'Nur Benutzer',
  skillsModelAvailable: 'Für Agent verfügbar',
  skillsOpen: 'Quelle öffnen',
  teamHeading: 'Agent-Teams',
  teamIntro: 'Der Teammodus gehört zur ausgewählten Stammkonversation. Mitglieder verwenden Subagents und koordinieren sich über die gemeinsame Aufgabentafel.',
  teamNoSession: 'Wählen Sie eine Konversation aus, um deren Teammodus zu prüfen.',
  teamChild: 'Dies ist eine untergeordnete Konversation. Der Teammodus wird in der Stammkonversation verwaltet.',
  teamManaged: 'Vom Stamm verwaltet',
  teamOpen: 'Konversation öffnen',
  teamLoading: 'Teamstatus der ausgewählten Konversation wird geladen…',
  teamEnabledDescription: 'Der Teammodus ist aktiv. Einstellungen finden Sie im Modellmenü, Mitglieder und Aufgaben im Sitzungsbereich.',
  teamDisabledDescription: 'Der Teammodus ist aus. Aktivieren Sie ihn im Modellmenü, wenn eine Aufgabe koordinierte Agents benötigt.',
  teamOn: 'Aktiv',
  teamOff: 'Aus',
  teamPending: 'Ausstehend',
  teamActive: 'In Arbeit',
  teamCompleted: 'Abgeschlossen',
  teamFailed: 'Warnung der Aufgabentafel: {message}',
  runtimeHeading: 'Laufzeit',
  runtimeIntro: 'Die tatsächliche Modellroute der ausgewählten Konversation und der Katalog dieses Hosts. Modelle werden im Modellmenü der Konversation gewechselt.',
  runtimeNoSession: 'Wählen Sie eine Konversation aus, um deren Laufzeit zu prüfen.',
  runtimeLoading: 'Laufzeit der ausgewählten Konversation wird geladen…',
  runtimeFailed: 'Laufzeit konnte nicht geladen werden: {message}',
  runtimeRetry: 'Erneut versuchen',
  runtimeUnresolved: 'Modellroute ist noch nicht aufgelöst',
  runtimeRoutable: 'Verfügbar',
  runtimeUnroutable: 'Nicht verfügbar',
  runtimeChecking: 'Wird geprüft',
  runtimeReasoning: 'Denkstufe: {effort}',
  runtimeCatalogSummary: '{providers} Provider · {models} Modelle auf diesem Host verfügbar',
  runtimeProviderFailures: '{count} Provider-Kataloge fehlgeschlagen',
  runtimeOpen: 'Konversation öffnen',
  nav: 'Agentenvoreinstellungen',

  setDefault: 'Als Standard für neue Aufgabe festlegen',
  view: 'Konfiguration anzeigen',

  presetStandardName: 'Standardmodus',
  presetStandardDescription:
    'Arbeiten Sie mit Code, Dateien und Informationen. Geeignet für die meisten Aufgaben, da bei Bedarf Suche, Bearbeitung, Terminalbefehle und andere Tools verfügbar sind.',
  presetPtcName: 'PTC-Modus',
  presetPtcDescription:
    'Beinhaltet alle Funktionen des Standardmodus. Besser geeignet für Aufgaben, bei denen Tools stapelweise aufgerufen und die Ergebnisse dann gefiltert, organisiert, dedupliziert, gezählt oder zusammengefasst werden.',
  presetMinimalName: 'Minimalmodus',
  presetMinimalDescription:
    'Der Agent verwendet ein Terminal und das Lesen von Bildern mit Kontextkomprimierung. Nützlich zum Testen und Vergleichen der Grundleistung.',
  presetCordisName: 'Erstellermodus',
  presetCordisDescription:
    'Passen Sie DSH durch Gespräche an. Lassen Sie den Agenten Plugins schreiben, die Funktionen oder Benutzeroberflächen hinzufügen, oder kombinieren Sie Tools und Eingabeaufforderungen, um Ihren eigenen Modus zu erstellen.',

  inUse: 'Neuer Aufgabenstandard',

  noDescription: 'Keine Beschreibung.',
  brokenBadge: 'Laden fehlgeschlagen',

  switchRefused: 'Konnte nicht zu {name} wechseln: {reason}',
  standardUnavailable: 'Der Standardmodus ist nicht verfügbar. Stellen Sie es wieder her oder wählen Sie einen anderen verfügbaren Modus.',

  close: 'Schließen',

  creatorDraft: 'Lassen Sie sich vom Agenten beim Erstellen einer Voreinstellung helfen',
  createPlugin: 'Lassen Sie den Agenten ein Plugin erstellen',
  createPluginDescription: 'Wechseln Sie in den Erstellermodus und erstellen Sie Ihr eigenes DSH-Plugin',
  createPluginChecking: 'Prüfen, ob der Creator-Modus verfügbar ist',
  createPluginUnavailable: 'Vorübergehend nicht verfügbar. Öffnen Sie dieses Menü erneut, um es erneut zu versuchen',
  createPluginMissing: 'Der Creator-Modus ist in dieser Konfiguration nicht enthalten',

} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  ...guideRu,
  builtInGroup: 'Встроенный', customGroup: 'Пользовательский',
  sectionIntro: 'Выбирайте инструменты агента и то, как они работают. Используйте стандартный режим для повседневных задач или режим Creator, чтобы расширить возможности DSH.',

  seatHint: 'Выберите предустановку агента для вашей новой задачи',
  headerHint: 'Предварительная настройка агента, выбранная при запуске этой задачи',
  panel: 'AI',
  panelIntro: 'Управляйте настройками агентов, памятью и CLI для ИИ. Смотрите навыки, команду и среду выполнения текущей беседы.',
  cliHeading: 'CLI для ИИ',
  cliIntro: 'Делегируйте независимые задачи Claude Code или Codex. MAIKO использует их собственную аутентификацию и настройки.',
  cliDescription: 'Выполняет одну задачу в новом изолированном сеансе CLI и возвращает ответ текущему агенту.',
  cliManageNamed: 'Управлять {name}',
  memoryHeading: 'Память',
  memoryIntro: 'Переносите решения и рабочий контекст проекта между сеансами, не копируя всю историю в каждый запрос.',
  memoryDescription: 'Извлекает нужную память перед каждым ходом, сохраняет завершённые диалоги и поддерживает доступные для поиска страницы знаний.',
  memoryManage: 'Управлять памятью',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills, доступные выбранному диалогу. Введите / в чате, чтобы вызвать Skill; откройте здесь его источник, если провайдер предоставляет файл SKILL.md.',
  skillsSearchLabel: 'Поиск Skills',
  skillsSearchPlaceholder: 'Поиск Skills',
  skillsLoading: 'Загрузка Skills выбранного диалога…',
  skillsNoSession: 'Выберите диалог, чтобы просмотреть его Skills.',
  skillsEmpty: 'В этом диалоге нет Skills, доступных для вызова пользователем.',
  skillsEmptySearch: 'Нет Skills, соответствующих поиску.',
  skillsFailed: 'Не удалось загрузить Skills: {message}',
  skillsRetry: 'Повторить',
  skillsUserOnly: 'Только пользователь',
  skillsModelAvailable: 'Доступен агенту',
  skillsOpen: 'Открыть источник',
  teamHeading: 'Команды агентов',
  teamIntro: 'Командный режим относится к выбранному корневому диалогу. Участники используют субагентов и общую доску задач.',
  teamNoSession: 'Выберите диалог, чтобы посмотреть его командный режим.',
  teamChild: 'Это дочерний диалог. Командный режим управляется из корневого диалога.',
  teamManaged: 'Управляется корнем',
  teamOpen: 'Открыть диалог',
  teamLoading: 'Загрузка состояния команды выбранного диалога…',
  teamEnabledDescription: 'Командный режим включён. Настройки находятся в меню модели, участники и задачи — на панели сессии.',
  teamDisabledDescription: 'Командный режим выключен. Включите его в меню модели, когда задаче нужна координация нескольких агентов.',
  teamOn: 'Включён',
  teamOff: 'Выключен',
  teamPending: 'Ожидают',
  teamActive: 'В работе',
  teamCompleted: 'Завершены',
  teamFailed: 'Предупреждение доски задач: {message}',
  runtimeHeading: 'Среда выполнения',
  runtimeIntro: 'Фактический маршрут модели выбранного диалога и каталог этого хоста. Модель меняется в меню модели диалога.',
  runtimeNoSession: 'Выберите диалог, чтобы посмотреть его среду выполнения.',
  runtimeLoading: 'Загрузка среды выполнения выбранного диалога…',
  runtimeFailed: 'Не удалось загрузить среду выполнения: {message}',
  runtimeRetry: 'Повторить',
  runtimeUnresolved: 'Маршрут модели ещё не определён',
  runtimeRoutable: 'Доступен',
  runtimeUnroutable: 'Недоступен',
  runtimeChecking: 'Проверка',
  runtimeReasoning: 'Уровень рассуждения: {effort}',
  runtimeCatalogSummary: '{providers} Providers · {models} моделей доступны на этом хосте',
  runtimeProviderFailures: 'Не загружено каталогов Provider: {count}',
  runtimeOpen: 'Открыть диалог',
  nav: 'Настройки агента',

  setDefault: 'Установить в качестве новой задачи по умолчанию',
  view: 'Посмотреть конфигурацию',

  presetStandardName: 'Стандартный режим',
  presetStandardDescription:
    'Работайте с кодом, файлами и информацией. Подходит для большинства задач, с поиском, редактированием, командами терминала и другими инструментами, доступными по мере необходимости.',
  presetPtcName: 'Режим PTC',
  presetPtcDescription:
    'Включает все возможности стандартного режима. Лучше подходит для задач, которые вызывают инструменты в пакетном режиме, а затем фильтруют, организуют, дедуплицируют, подсчитывают или суммируют результаты.',
  presetMinimalName: 'Минимальный режим',
  presetMinimalDescription:
    'Агент использует терминал и чтение изображений со сжатием контекста. Полезно для тестирования и сравнения его базовой производительности.',
  presetCordisName: 'Режим автора',
  presetCordisDescription:
    'Настройте DSH через разговор. Позвольте агенту писать плагины, которые добавляют функции или пользовательский интерфейс, или комбинируйте инструменты и подсказки для создания собственного режима.',

  inUse: 'Новая задача по умолчанию',

  noDescription: 'Нет описания.',
  brokenBadge: 'Не удалось загрузить',

  switchRefused: 'Не удалось переключиться на {name}: {reason}',
  standardUnavailable: 'Стандартный режим недоступен. Восстановите его или выберите другой доступный режим.',

  close: 'Закрыть',

  creatorDraft: 'Позвольте агенту помочь мне создать пресет',
  createPlugin: 'Позвольте агенту создать плагин',
  createPluginDescription: 'Войдите в режим Creator и создайте свой собственный плагин DSH.',
  createPluginChecking: 'Проверка доступности режима Creator',
  createPluginUnavailable: 'Временно недоступен. Откройте это меню еще раз, чтобы повторить попытку.',
  createPluginMissing: 'Режим Creator не включен в эту конфигурацию.',

} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  ...guidePt,
  builtInGroup: 'Integrado', customGroup: 'Personalizado',
  sectionIntro: 'Escolha as ferramentas do agente e como funciona. Use o modo Padrão para tarefas diárias ou o modo Criador para adicionar recursos ao DSH.',

  seatHint: 'Escolha a predefinição de agente para sua nova tarefa',
  headerHint: 'A predefinição do agente escolhida quando esta tarefa foi iniciada',
  panel: 'AI',
  panelIntro: 'Gerencie as predefinições de agentes, a memória e as CLIs de IA. Veja as habilidades, a equipe e o ambiente de execução desta conversa.',
  cliHeading: 'CLIs de IA',
  cliIntro: 'Delegue tarefas independentes ao Claude Code ou Codex. O MAIKO usa a autenticação e as configurações nativas deles.',
  cliDescription: 'Executa uma tarefa em uma nova sessão de CLI isolada e devolve a resposta ao agente atual.',
  cliManageNamed: 'Gerenciar {name}',
  memoryHeading: 'Memória',
  memoryIntro: 'Mantenha decisões e contexto do projeto entre sessões sem copiar todo o histórico em cada prompt.',
  memoryDescription: 'Recupera a memória relevante antes de cada turno, retém conversas concluídas e mantém páginas de conhecimento pesquisáveis.',
  memoryManage: 'Gerenciar memória',
  memoryProvider: 'Hindsight',
  skillsHeading: 'Skills',
  skillsIntro: 'Skills disponíveis para a conversa selecionada. Digite / no chat para invocar uma; abra sua fonte aqui quando o provedor expuser um arquivo SKILL.md.',
  skillsSearchLabel: 'Pesquisar Skills',
  skillsSearchPlaceholder: 'Pesquisar Skills',
  skillsLoading: 'Carregando os Skills da conversa selecionada…',
  skillsNoSession: 'Selecione uma conversa para inspecionar seus Skills.',
  skillsEmpty: 'Esta conversa não expõe Skills que o usuário possa invocar.',
  skillsEmptySearch: 'Nenhum Skill corresponde a esta pesquisa.',
  skillsFailed: 'Não foi possível carregar os Skills: {message}',
  skillsRetry: 'Tentar novamente',
  skillsUserOnly: 'Somente usuário',
  skillsModelAvailable: 'Disponível para o agente',
  skillsOpen: 'Abrir fonte',
  teamHeading: 'Equipes de agentes',
  teamIntro: 'O modo de equipe pertence à conversa raiz selecionada. Os membros usam subagentes e se coordenam pelo quadro de tarefas compartilhado.',
  teamNoSession: 'Selecione uma conversa para consultar o modo de equipe.',
  teamChild: 'Esta é uma conversa filha. O modo de equipe é gerenciado pela conversa raiz.',
  teamManaged: 'Gerenciado pela raiz',
  teamOpen: 'Abrir conversa',
  teamLoading: 'Carregando o estado da equipe da conversa selecionada…',
  teamEnabledDescription: 'O modo de equipe está ativo. As configurações ficam no menu de modelo; membros e tarefas, no painel da sessão.',
  teamDisabledDescription: 'O modo de equipe está desativado. Ative-o no menu de modelo quando a tarefa precisar de agentes coordenados.',
  teamOn: 'Ativo',
  teamOff: 'Desativado',
  teamPending: 'Pendentes',
  teamActive: 'Em andamento',
  teamCompleted: 'Concluídas',
  teamFailed: 'Aviso do quadro: {message}',
  runtimeHeading: 'Ambiente de execução',
  runtimeIntro: 'A rota de modelo real da conversa selecionada e o catálogo deste Host. Altere o modelo pelo menu da conversa.',
  runtimeNoSession: 'Selecione uma conversa para consultar seu ambiente de execução.',
  runtimeLoading: 'Carregando o ambiente de execução da conversa selecionada…',
  runtimeFailed: 'Não foi possível carregar o ambiente de execução: {message}',
  runtimeRetry: 'Tentar novamente',
  runtimeUnresolved: 'A rota do modelo ainda não foi resolvida',
  runtimeRoutable: 'Disponível',
  runtimeUnroutable: 'Indisponível',
  runtimeChecking: 'Verificando',
  runtimeReasoning: 'Raciocínio: {effort}',
  runtimeCatalogSummary: '{providers} Providers · {models} modelos disponíveis neste Host',
  runtimeProviderFailures: 'Falha em {count} catálogos de Provider',
  runtimeOpen: 'Abrir conversa',
  nav: 'Predefinições de agente',

  setDefault: 'Definir como nova tarefa padrão',
  view: 'Ver configuração',

  presetStandardName: 'Modo padrão',
  presetStandardDescription:
    'Trabalhe com código, arquivos e informações. Adequado para a maioria das tarefas, com pesquisa, edição, comandos de terminal e outras ferramentas disponíveis conforme necessário.',
  presetPtcName: 'modo PTC',
  presetPtcDescription:
    'Inclui todos os recursos do modo Padrão. Mais adequado para tarefas que chamam ferramentas em lotes e depois filtram, organizam, desduplicam, contam ou resumem os resultados.',
  presetMinimalName: 'Modo mínimo',
  presetMinimalDescription:
    'O agente utiliza terminal e leitura de imagens, com compactação de contexto. Útil para testar e comparar seu desempenho básico.',
  presetCordisName: 'Modo criador',
  presetCordisDescription:
    'Personalize DSH por meio de conversa. Deixe o agente escrever plug-ins que adicionem recursos ou UI, ou combine ferramentas e prompts para criar seu próprio modo.',

  inUse: 'Novo padrão de tarefa',

  noDescription: 'Nenhuma descrição.',
  brokenBadge: 'Falha ao carregar',

  switchRefused: 'Não foi possível mudar para {name}: {reason}',
  standardUnavailable: 'O modo padrão não está disponível. Restaure-o ou escolha outro modo disponível.',

  close: 'Fechar',

  creatorDraft: 'Deixe o agente me ajudar a criar uma predefinição',
  createPlugin: 'Deixe o agente criar um plugin',
  createPluginDescription: 'Entre no modo Criador e crie seu próprio plug-in DSH',
  createPluginChecking: 'Verificando se o modo Criador está disponível',
  createPluginUnavailable: 'Temporariamente indisponível. Reabra este menu para tentar novamente',
  createPluginMissing: 'O modo criador não está incluído nesta configuração',

} satisfies Record<keyof typeof en, string>
