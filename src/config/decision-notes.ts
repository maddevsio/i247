import { defaultPolicy } from './policy.js';
import { z } from 'zod';
import { VerbRefusal } from '../model/verb-refusal.js';

export const decisionNotesSchema = z.string().trim().min(1);

/** Bound the original notes before schema parsing or any external operation. */
export function validateNotesLength(notes: string, limit = defaultPolicy.decisionNotesCharacters) {
  if (notes.length > limit) throw new VerbRefusal(`NOTES limit is ${limit} characters; actual length ${notes.length}; next: shorten NOTES to the limit and link detailed evidence`);
  if (!notes.trim()) throw new VerbRefusal('NOTES must contain decision evidence');
}
