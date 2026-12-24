/** Session-scoped, authenticated, transient composer hint. */
export const NEXT_PATH = '/api/maiko/next-message'

/**
 * Only offer ready-to-send drafts. Reject questions even when the model omitted punctuation.
 * @param text Candidate supplied by the model.
 * @returns Whether the candidate passes the composer filters.
 */
export function safeSuggestion(text: unknown): text is string {
  return typeof text === 'string' && text.trim().length >= 2 && text.length <= 160
    && !/[\x00-\x1f\u2028\u2029\u202a-\u202e\u2066-\u2069<>]|^\s*[/@!]|https?:|sk-/i.test(text)
    && !/^(?:none|null|n\/a|无|无需建议|无建议|暂无建议)[。.!！]?$/i.test(text.trim())
    && !/^(?:我可以|我会|建议[:：]|下一步[:：]|[`#*]|- |\d+[.、] )/u.test(text.trim())
    && !/[?？]|[吗呢么][。！!\s]*$|^(?:要不要|需不需要|需要我|要我|能否|可否|是否|怎么|如何|为什么|哪个|哪种|下一步怎么|你更推荐)/u.test(text.trim())
    && !/^(?:who|what|when|where|why|which|how|(?:can|could|should|would|do|did|will|may) (?:i|we|you))\b/i.test(text.trim())
    && !/密码|密钥|验证码|删除|清空|授权|批准|发送给|群发|转账|发布到|推送到|强制推送|danger-full-access/i.test(text)
    && !/\b(?:delete|erase|send|publish|approve|grant|password|secret|token|sudo|rm -rf)\b/i.test(text)
}
