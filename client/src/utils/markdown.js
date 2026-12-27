/**
 * Unescapes common LLM Markdown escape artifacts (e.g. \|, \#, \*, ////)
 * while preserving valid Markdown syntax.
 */
export function cleanMarkdownArtifacts(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\\([|#*_`~[\]])/g, '$1')
    .replace(/\/{3,}/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
