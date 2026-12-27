import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanMarkdownArtifacts } from '../src/utils/markdown.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, '../src');

test('cleanMarkdownArtifacts unescapes LLM artifacts while preserving valid Markdown', () => {
  const input = '\\### Score Summary\n\\| Team \\| Runs \\|\n\\| --- \\| --- \\|\n\\| **India** \\| 165/4 \\|\n////\n- \\*Valid\\* item';
  const cleaned = cleanMarkdownArtifacts(input);

  assert.match(cleaned, /^### Score Summary/m);
  assert.match(cleaned, /^\| Team \| Runs \|/m);
  assert.match(cleaned, /\*\*India\*\*/);
  assert.doesNotMatch(cleaned, /\\\\|\\\\#|\/\/\/\//);
});

test('AskMatchPanel uses MarkdownText safely without dangerouslySetInnerHTML', () => {
  const mdSrc = fs.readFileSync(path.join(clientSrcDir, 'components/common/MarkdownText.jsx'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(clientSrcDir, 'components/match/AskMatchPanel.jsx'), 'utf8');

  assert.doesNotMatch(mdSrc, /dangerouslySetInnerHTML\s*=/);
  assert.match(panelSrc, /<MarkdownText text=\{entry\.text\} \/>/);
});
