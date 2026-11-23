import { z } from 'zod';

const communicationSchema = z.strictObject({
  intents: z.strictObject({
    act: z.string().regex(/^[a-z]+$/).default('act'),
    ask: z.string().regex(/^[a-z]+$/).default('ask'),
    fyi: z.string().regex(/^[a-z]+$/).default('fyi'),
    ack: z.string().regex(/^[a-z]+$/).default('ack'),
    declined: z.string().regex(/^[a-z]+$/).default('declined'),
  }).prefault({}).refine(value => new Set(Object.values(value)).size === Object.keys(value).length, 'Intent names must be unique'),
});

export default communicationSchema;
