import { z } from 'zod';
import { VerbRefusal } from './verb-refusal.js';

export const decisionNotesLimit = 16000;
export const decisionNotesSchema = z.string().trim().min(1).max(decisionNotesLimit);

/** Bound the original notes before schema parsing or any external operation. */
export function validateNotesLength(notes: string) {
  if (notes.length > decisionNotesLimit) throw new VerbRefusal(`NOTES limit is ${decisionNotesLimit} characters; actual length ${notes.length}`);
  if (!notes.trim()) throw new VerbRefusal('NOTES must contain decision evidence');
}
