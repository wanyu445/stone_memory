const test = require('node:test');
const assert = require('node:assert/strict');
const { extractAssistantReply: extract, cleanConversationMessage: clean } = require('../src/lib/assistant-reply');

for (const [name, input, expected] of [
  ['plain', 'I thought about it. Here is my answer.', 'I thought about it. Here is my answer.'],
  ['unrelated custom tag', '<thinking-example>Keep</thinking-example>', '<thinking-example>Keep</thinking-example>'],
  ['think', '<think>private</think>\nAnswer', 'Answer'],
  ['thinking attributes', ' \n<THINKING mode="x">private</THINKING> Answer', 'Answer'],
  ['analysis', '<analysis>private</analysis>Answer', 'Answer'],
  ['reasoning', '<reasoning>private</reasoning>Answer', 'Answer'],
  ['details Chinese', '<details open><summary>思考过程</summary>private</details>\nAnswer', 'Answer'],
  ['details English', '<details><summary>Reasoning</summary>private</details>Answer', 'Answer'],
  ['details nested', '<details><summary>思维链</summary>a<details><summary>sub</summary>b</details>c</details>Answer', 'Answer'],
  ['titleless nested thinking', '<details><thinking>private</thinking></details>Answer', 'Answer'],
  ['multiple', '<think>a</think>\n<details><summary>思绪</summary>b</details>Answer', 'Answer'],
  ['ordinary details', '<details><summary>Recipe</summary>Ingredients</details>', '<details><summary>Recipe</summary>Ingredients</details>'],
  ['unmarked details', '<details>Ordinary content</details>', '<details>Ordinary content</details>'],
  ['quoted code', '```html\n<think>example</think>\n```\nAnswer', '```html\n<think>example</think>\n```\nAnswer'],
  ['prose example', 'Here is <think>an example</think>.', 'Here is <think>an example</think>.'],
  ['blockquote', '> <thinking>example</thinking>', '> <thinking>example</thinking>'],
  ['nested same tag', '<think>a<think>b</think>c</think>Answer', 'Answer'],
  ['closing inside fenced code', '<think>\n```html\n</think>\n```\nprivate</think>Answer', 'Answer'],
  ['closing inside inline code', '<thinking>example `</thinking>` private</thinking>Answer', 'Answer'],
  ['incomplete', '<think>unfinished', ''],
  ['incomplete details', '<details><summary>思考</summary>unfinished', ''],
]) test(name, () => {
  const result = extract(input);
  assert.equal(result.text, expected);
  assert.equal(extract(result.text).text, expected, 'idempotent');
});

test('never strips user or tool content', () => {
  for (const role of ['user', 'tool']) {
    const row = { role, content: '<thinking>user example</thinking>Keep' };
    assert.equal(clean(row), row);
  }
});
test('preserves identity and timestamps, does not mutate input', () => {
  const row = { timestamp: '2030-01-02T03:04:05Z', type: 'assistant', text: '<thinking>x</thinking>Reply' };
  assert.deepEqual(clean(row), { ...row, text: 'Reply' });
  assert.equal(row.text, '<thinking>x</thinking>Reply');
});
