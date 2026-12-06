import { createElement } from 'react';

export function caption(value: string): string {
  return value || 'Untitled';
}

export function Caption({ input }: { input: string }) {
  return createElement('output', { role: 'status' }, caption(input));
}
