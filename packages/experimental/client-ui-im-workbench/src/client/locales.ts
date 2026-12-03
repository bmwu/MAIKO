/** Simplified Chinese is the key-set source of truth for the IM Workbench project. */
export const zh = {
  title: '聊天',
  loading: '正在加载外部聊天…',
  empty: '暂无外部聊天；连接飞书后会显示在这里。',
  error: '暂时无法读取外部聊天。',
  retry: '重试',
  'platform.feishu': '飞书',
  'platform.qq': 'QQ',
  'platform.other': '外部',
  'platform.mixed': '多平台',
  'row.chatCount': '{platform} · {n} 个聊天',
  'row.open': '打开{title}',
} satisfies Record<string, string>

/** Translation key accepted by the external-chat Workbench project. */
export type ImWorkbenchLocaleKey = keyof typeof zh

/** English translations for the external-chat Workbench project. */
export const en = {
  title: 'Chat', loading: 'Loading external chats…', empty: 'No external chats yet. Connected Feishu chats appear here.',
  error: 'External chats are temporarily unavailable.', retry: 'Retry',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'External', 'platform.mixed': 'Multiple platforms',
  'row.chatCount': '{platform} · {n} chats', 'row.open': 'Open {title}',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** Japanese translations for the external-chat Workbench project. */
export const ja = {
  title: 'チャット', loading: '外部チャットを読み込んでいます…', empty: '外部チャットはまだありません。Feishu に接続するとここに表示されます。',
  error: '外部チャットを読み込めません。', retry: '再試行',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': '外部', 'platform.mixed': '複数プラットフォーム',
  'row.chatCount': '{platform} · {n} 件のチャット', 'row.open': '{title}を開く',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** Spanish translations for the external-chat Workbench project. */
export const es = {
  title: 'Chat', loading: 'Cargando chats externos…', empty: 'Aún no hay chats externos. Los chats de Feishu conectados aparecerán aquí.',
  error: 'Los chats externos no están disponibles temporalmente.', retry: 'Reintentar',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'Externo', 'platform.mixed': 'Varias plataformas',
  'row.chatCount': '{platform} · {n} chats', 'row.open': 'Abrir {title}',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** French translations for the external-chat Workbench project. */
export const fr = {
  title: 'Chat', loading: 'Chargement des chats externes…', empty: 'Aucun chat externe. Les chats Feishu connectés apparaîtront ici.',
  error: 'Les chats externes sont temporairement indisponibles.', retry: 'Réessayer',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'Externe', 'platform.mixed': 'Plusieurs plateformes',
  'row.chatCount': '{platform} · {n} chats', 'row.open': 'Ouvrir {title}',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** German translations for the external-chat Workbench project. */
export const de = {
  title: 'Chat', loading: 'Externe Chats werden geladen…', empty: 'Noch keine externen Chats. Verbundene Feishu-Chats erscheinen hier.',
  error: 'Externe Chats sind vorübergehend nicht verfügbar.', retry: 'Erneut versuchen',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'Extern', 'platform.mixed': 'Mehrere Plattformen',
  'row.chatCount': '{platform} · {n} Chats', 'row.open': '{title} öffnen',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** Russian translations for the external-chat Workbench project. */
export const ru = {
  title: 'Чат', loading: 'Загрузка внешних чатов…', empty: 'Внешних чатов пока нет. Подключённые чаты Feishu появятся здесь.',
  error: 'Внешние чаты временно недоступны.', retry: 'Повторить',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'Внешний', 'platform.mixed': 'Несколько платформ',
  'row.chatCount': '{platform} · {n} чатов', 'row.open': 'Открыть {title}',
} satisfies Record<ImWorkbenchLocaleKey, string>

/** Portuguese translations for the external-chat Workbench project. */
export const pt = {
  title: 'Chat', loading: 'Carregando chats externos…', empty: 'Ainda não há chats externos. Os chats conectados do Feishu aparecerão aqui.',
  error: 'Os chats externos estão temporariamente indisponíveis.', retry: 'Tentar novamente',
  'platform.feishu': 'Feishu', 'platform.qq': 'QQ', 'platform.other': 'Externo', 'platform.mixed': 'Várias plataformas',
  'row.chatCount': '{platform} · {n} chats', 'row.open': 'Abrir {title}',
} satisfies Record<ImWorkbenchLocaleKey, string>
