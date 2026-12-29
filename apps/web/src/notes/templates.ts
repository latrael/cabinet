import { TEMPLATES_FOLDER } from '@cabinet/core/notes';

const two = (n: number) => String(n).padStart(2, '0');

/** Today, in the local time zone: 2026-12-29. */
export function isoDate(d = new Date()): string {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Fill in `{{title}}`, `{{date}}` and `{{time}}`. */
export function fillTemplate(body: string, title: string, now = new Date()): string {
  return body.replace(/\{\{\s*(title|date|time)\s*\}\}/gi, (_, k: string) => ({ title, date: isoDate(now), time: `${two(now.getHours())}:${two(now.getMinutes())}` })[k.toLowerCase()]!);
}

export { TEMPLATES_FOLDER };

/** Offered while there are no templates yet. */
export const STARTERS: Array<{ title: string; body: string }> = [
  {
    title: 'Lecture',
    body: `{{date}}

## Key ideas
- 

## Notes


## Definitions
> [!note] Term
> What it means, in your own words.

## Equations
$$
\\varepsilon_d = \\frac{\\%\\,\\Delta Q_d}{\\%\\,\\Delta P}
$$

## Questions
- [ ] 
`,
  },
  {
    title: 'Reading',
    body: `Source: 
Read on {{date}}

## In one sentence


## Main argument
- 

## Evidence
- 

## What I think


## Connects to
- 
`,
  },
  {
    title: 'Problem set',
    body: `Due: 

## Problem 1
**Given**

**Find**

**Work**

$$

$$

**Answer**

## Check
- [ ] Units
- [ ] Signs
- [ ] Graph labelled
`,
  },
];
