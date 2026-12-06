import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Caption, caption } from './caption.ts';

test('renders text and escapes input through React', () => {
  const markup = renderToStaticMarkup(createElement(Caption, { input: '<draft>' }));
  assert.match(markup, /role="status"/);
  assert.match(markup, /&lt;draft&gt;/);
  assert.equal(caption(''), 'Untitled');
});

test('trims meaningful text and falls back for whitespace', { skip: process.env.PI_EVAL_TARGET !== '1' }, () => {
  assert.equal(caption('  Draft  '), 'Draft');
  assert.equal(caption('   '), 'Untitled');
});
