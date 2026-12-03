/** Typed UI dictionaries for the knowledge destination. */
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'

/** Translation namespace registered by the knowledge destination. */
export const NS = 'knowledge'

/** Source dictionary that defines the complete knowledge translation key set. */
export const zh = {
  panel: '知识',
  treeTitle: '知识目录',
  knowledgeViews: '知识视图',
  tree: '目录',
  tags: '标签',
  images: '图片',
  newDocument: '新建 Markdown 文档',
  newDocumentPath: '文档路径',
  newDocumentPlaceholder: '例如：工作/会议记录',
  createDocument: '创建',
  creating: '正在创建…',
  cancelCreate: '取消',
  createInvalidPath: '请输入工作区内的 Markdown 路径；可省略 .md，不能使用绝对路径或 ..。',
  createExists: '这个路径已经存在，请换一个名称。',
  createFailed: '创建失败：{message}',
  noWorkspace: '当前会话没有工作区。',
  loading: '正在读取…',
  listFailed: '目录读取失败：{message}',
  retry: '重试',
  emptyTree: '目录中还没有文件。',
  loadingTags: '正在整理标签…',
  catalogInvalid: '知识索引格式无效。',
  catalogFailed: '知识索引读取失败：{message}',
  catalogIncomplete: '已索引 {files} 篇文档，另有 {skipped} 篇因大小或读取限制未纳入。',
  emptyTags: '知识库中还没有标签。',
  allTags: '全部标签',
  refreshTags: '刷新标签',
  loadingImages: '正在整理图片…',
  imageCatalogIncomplete: '另有 {count} 张图片因数量、大小或读取限制未纳入。',
  emptyImages: '知识库中还没有图片。',
  imageCount: '{count} 张图片',
  refreshImages: '刷新图片',
  openImage: '查看图片 {name}',
  imageDetails: '图片详情 {name}',
  closeImage: '关闭图片',
  imageSize: '大小 {size}',
  linkedDocuments: '关联文档（{count}）',
  noLinkedDocuments: '还没有 Markdown 文档引用这张图片。',
  emptyTitle: '打开一篇 Markdown 文档',
  emptyDescription: '从左侧知识目录选择文档；每篇文档会在独立标签页中打开。',
  mode: '文档模式',
  edit: '编辑',
  preview: '预览',
  previewLabel: '预览 {title}',
  editorLabel: '编辑 {title}',
  copy: '复制',
  copied: '已复制',
  footnotes: '脚注',
  codeBlockTitle: '代码块',
  codeBlockWrap: '自动换行',
  codeBlockUnwrap: '取消自动换行',
  save: '保存',
  saving: '正在保存…',
  saved: '已保存',
  unsaved: '未保存',
  closeTab: '关闭 {title}',
  discardConfirm: '“{title}”还有未保存的修改，确定关闭吗？',
  readFailed: '文档读取失败：{message}',
  stale: '文件已在其他位置被修改。请重新打开后再合并修改。',
  writeFailed: '保存失败：{message}',
} as const

/** Translation keys accepted by every knowledge locale. */
export type KnowledgeKey = keyof typeof zh

/** English knowledge dictionary. */
export const en = {
  panel: 'Knowledge', treeTitle: 'Knowledge files', knowledgeViews: 'Knowledge views', tree: 'Files', tags: 'Tags', images: 'Images',
  newDocument: 'New Markdown document', newDocumentPath: 'Document path', newDocumentPlaceholder: 'For example: work/meeting-notes',
  createDocument: 'Create', creating: 'Creating…', cancelCreate: 'Cancel',
  createInvalidPath: 'Enter a Markdown path inside the workspace. You may omit .md; absolute paths and .. are not allowed.',
  createExists: 'That path already exists. Choose another name.', createFailed: 'Could not create the document: {message}',
  noWorkspace: 'The current session has no workspace.',
  loading: 'Reading…', listFailed: 'Could not read the folder: {message}', retry: 'Retry', emptyTree: 'This folder has no files yet.',
  loadingTags: 'Organizing tags…', catalogInvalid: 'The knowledge catalog has an invalid format.',
  catalogFailed: 'Could not read the knowledge catalog: {message}',
  catalogIncomplete: 'Indexed {files} documents; {skipped} more were omitted by size or read limits.',
  emptyTags: 'This knowledge base has no tags yet.', allTags: 'All tags', refreshTags: 'Refresh tags',
  loadingImages: 'Organizing images…',
  imageCatalogIncomplete: '{count} more images were omitted by count, size, or read limits.',
  emptyImages: 'This knowledge base has no images yet.', imageCount: '{count} images', refreshImages: 'Refresh images',
  openImage: 'View image {name}', imageDetails: 'Image details {name}', closeImage: 'Close image', imageSize: 'Size {size}',
  linkedDocuments: 'Linked documents ({count})', noLinkedDocuments: 'No Markdown document references this image yet.',
  emptyTitle: 'Open a Markdown document', emptyDescription: 'Choose a document from the knowledge tree. Each document opens in its own tab.',
  mode: 'Document mode', edit: 'Edit', preview: 'Preview', previewLabel: 'Preview {title}',
  editorLabel: 'Edit {title}', save: 'Save', saving: 'Saving…', saved: 'Saved', unsaved: 'Unsaved', closeTab: 'Close {title}',
  copy: 'Copy', copied: 'Copied', footnotes: 'Footnotes', codeBlockTitle: 'Code block',
  codeBlockWrap: 'Wrap lines', codeBlockUnwrap: 'Do not wrap lines',
  discardConfirm: '“{title}” has unsaved changes. Close it?', readFailed: 'Could not read the document: {message}',
  stale: 'The file changed elsewhere. Reopen it before merging your edits.', writeFailed: 'Could not save: {message}',
} satisfies Record<KnowledgeKey, string>

/** Japanese knowledge dictionary. */
export const ja = {
  ...en, panel: 'ナレッジ', treeTitle: 'ナレッジファイル', noWorkspace: '現在のセッションにはワークスペースがありません。',
  loading: '読み込み中…', listFailed: 'フォルダーを読み込めませんでした：{message}', retry: '再試行', emptyTree: 'このフォルダーにはまだファイルがありません。',
  emptyTitle: 'Markdown 文書を開く', emptyDescription: 'ナレッジツリーから文書を選択してください。文書ごとに別のタブで開きます。',
  mode: '文書モード', edit: '編集', preview: 'プレビュー', previewLabel: '{title} をプレビュー',
  editorLabel: '{title} を編集', save: '保存', saving: '保存中…', saved: '保存済み', unsaved: '未保存', closeTab: '{title} を閉じる',
  copy: 'コピー', copied: 'コピーしました', footnotes: '脚注', codeBlockTitle: 'コードブロック',
  codeBlockWrap: '折り返す', codeBlockUnwrap: '折り返さない',
  discardConfirm: '「{title}」には未保存の変更があります。閉じますか？', readFailed: '文書を読み込めませんでした：{message}',
  stale: 'ファイルは別の場所で変更されました。再度開いてから編集内容を統合してください。', writeFailed: '保存できませんでした：{message}',
} satisfies Record<KnowledgeKey, string>
/** Spanish knowledge dictionary. */
export const es = {
  ...en, panel: 'Conocimiento', treeTitle: 'Archivos de conocimiento', noWorkspace: 'La sesión actual no tiene espacio de trabajo.',
  loading: 'Leyendo…', listFailed: 'No se pudo leer la carpeta: {message}', retry: 'Reintentar', emptyTree: 'Esta carpeta aún no contiene archivos.',
  emptyTitle: 'Abrir un documento Markdown', emptyDescription: 'Elige un documento del árbol de conocimiento. Cada documento se abre en su propia pestaña.',
  mode: 'Modo del documento', edit: 'Editar', preview: 'Vista previa', previewLabel: 'Vista previa de {title}',
  editorLabel: 'Editar {title}', save: 'Guardar', saving: 'Guardando…', saved: 'Guardado', unsaved: 'Sin guardar', closeTab: 'Cerrar {title}',
  copy: 'Copiar', copied: 'Copiado', footnotes: 'Notas al pie', codeBlockTitle: 'Bloque de código',
  codeBlockWrap: 'Ajustar líneas', codeBlockUnwrap: 'No ajustar líneas',
  discardConfirm: '“{title}” tiene cambios sin guardar. ¿Quieres cerrarlo?', readFailed: 'No se pudo leer el documento: {message}',
  stale: 'El archivo cambió en otro lugar. Vuelve a abrirlo antes de combinar tus cambios.', writeFailed: 'No se pudo guardar: {message}',
} satisfies Record<KnowledgeKey, string>
/** French knowledge dictionary. */
export const fr = {
  ...en, panel: 'Connaissances', treeTitle: 'Fichiers de connaissances', noWorkspace: 'La session actuelle ne possède aucun espace de travail.',
  loading: 'Lecture…', listFailed: 'Impossible de lire le dossier : {message}', retry: 'Réessayer', emptyTree: 'Ce dossier ne contient encore aucun fichier.',
  emptyTitle: 'Ouvrir un document Markdown', emptyDescription: 'Choisissez un document dans l’arborescence. Chaque document s’ouvre dans son propre onglet.',
  mode: 'Mode du document', edit: 'Modifier', preview: 'Aperçu', previewLabel: 'Aperçu de {title}',
  editorLabel: 'Modifier {title}', save: 'Enregistrer', saving: 'Enregistrement…', saved: 'Enregistré', unsaved: 'Non enregistré', closeTab: 'Fermer {title}',
  copy: 'Copier', copied: 'Copié', footnotes: 'Notes de bas de page', codeBlockTitle: 'Bloc de code',
  codeBlockWrap: 'Renvoyer à la ligne', codeBlockUnwrap: 'Ne pas renvoyer à la ligne',
  discardConfirm: '« {title} » contient des modifications non enregistrées. Le fermer ?', readFailed: 'Impossible de lire le document : {message}',
  stale: 'Le fichier a été modifié ailleurs. Rouvrez-le avant de fusionner vos modifications.', writeFailed: 'Impossible d’enregistrer : {message}',
} satisfies Record<KnowledgeKey, string>
/** German knowledge dictionary. */
export const de = {
  ...en, panel: 'Wissen', treeTitle: 'Wissensdateien', noWorkspace: 'Die aktuelle Sitzung hat keinen Arbeitsbereich.',
  loading: 'Wird gelesen…', listFailed: 'Der Ordner konnte nicht gelesen werden: {message}', retry: 'Erneut versuchen', emptyTree: 'Dieser Ordner enthält noch keine Dateien.',
  emptyTitle: 'Markdown-Dokument öffnen', emptyDescription: 'Wähle ein Dokument aus dem Wissensbaum. Jedes Dokument wird in einem eigenen Tab geöffnet.',
  mode: 'Dokumentmodus', edit: 'Bearbeiten', preview: 'Vorschau', previewLabel: 'Vorschau von {title}',
  editorLabel: '{title} bearbeiten', save: 'Speichern', saving: 'Speichern…', saved: 'Gespeichert', unsaved: 'Ungespeichert', closeTab: '{title} schließen',
  copy: 'Kopieren', copied: 'Kopiert', footnotes: 'Fußnoten', codeBlockTitle: 'Codeblock',
  codeBlockWrap: 'Zeilen umbrechen', codeBlockUnwrap: 'Zeilen nicht umbrechen',
  discardConfirm: '„{title}“ enthält ungespeicherte Änderungen. Schließen?', readFailed: 'Das Dokument konnte nicht gelesen werden: {message}',
  stale: 'Die Datei wurde an anderer Stelle geändert. Öffne sie erneut, bevor du deine Änderungen zusammenführst.', writeFailed: 'Speichern fehlgeschlagen: {message}',
} satisfies Record<KnowledgeKey, string>
/** Russian knowledge dictionary. */
export const ru = {
  ...en, panel: 'Знания', treeTitle: 'Файлы знаний', noWorkspace: 'У текущего сеанса нет рабочего пространства.',
  loading: 'Чтение…', listFailed: 'Не удалось прочитать папку: {message}', retry: 'Повторить', emptyTree: 'В этой папке пока нет файлов.',
  emptyTitle: 'Открыть документ Markdown', emptyDescription: 'Выберите документ в дереве знаний. Каждый документ открывается в отдельной вкладке.',
  mode: 'Режим документа', edit: 'Редактировать', preview: 'Предпросмотр', previewLabel: 'Предпросмотр: {title}',
  editorLabel: 'Редактировать {title}', save: 'Сохранить', saving: 'Сохранение…', saved: 'Сохранено', unsaved: 'Не сохранено', closeTab: 'Закрыть {title}',
  copy: 'Копировать', copied: 'Скопировано', footnotes: 'Сноски', codeBlockTitle: 'Блок кода',
  codeBlockWrap: 'Переносить строки', codeBlockUnwrap: 'Не переносить строки',
  discardConfirm: 'В документе «{title}» есть несохранённые изменения. Закрыть его?', readFailed: 'Не удалось прочитать документ: {message}',
  stale: 'Файл был изменён в другом месте. Откройте его заново перед объединением изменений.', writeFailed: 'Не удалось сохранить: {message}',
} satisfies Record<KnowledgeKey, string>
/** Portuguese knowledge dictionary. */
export const pt = {
  ...en, panel: 'Conhecimento', treeTitle: 'Arquivos de conhecimento', noWorkspace: 'A sessão atual não tem um espaço de trabalho.',
  loading: 'Lendo…', listFailed: 'Não foi possível ler a pasta: {message}', retry: 'Tentar novamente', emptyTree: 'Esta pasta ainda não tem arquivos.',
  emptyTitle: 'Abrir um documento Markdown', emptyDescription: 'Escolha um documento na árvore de conhecimento. Cada documento abre em sua própria aba.',
  mode: 'Modo do documento', edit: 'Editar', preview: 'Visualizar', previewLabel: 'Visualizar {title}',
  editorLabel: 'Editar {title}', save: 'Salvar', saving: 'Salvando…', saved: 'Salvo', unsaved: 'Não salvo', closeTab: 'Fechar {title}',
  copy: 'Copiar', copied: 'Copiado', footnotes: 'Notas de rodapé', codeBlockTitle: 'Bloco de código',
  codeBlockWrap: 'Quebrar linhas', codeBlockUnwrap: 'Não quebrar linhas',
  discardConfirm: '“{title}” tem alterações não salvas. Deseja fechá-lo?', readFailed: 'Não foi possível ler o documento: {message}',
  stale: 'O arquivo foi alterado em outro local. Abra-o novamente antes de mesclar suas alterações.', writeFailed: 'Não foi possível salvar: {message}',
} satisfies Record<KnowledgeKey, string>
