import { z } from 'zod';

const snapshotResponse = z.looseObject({
  data: z.looseObject({
    repository: z.looseObject({
      pullRequest: z.looseObject({ files: z.looseObject({ nodes: z.array(z.unknown()) }) }).nullish(),
    }),
  }),
});

export function readDeliverySnapshotResponse(output: string) {
  return snapshotResponse.parse(JSON.parse(output));
}
