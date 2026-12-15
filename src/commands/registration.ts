import type { z } from 'zod';
import type { CliContext } from '../cli/input.js';

export interface Registration {
  name: string;
  inputs: string;
  description: string;
  permission: string | null;
  order: number;
  fields?: Record<string, z.ZodType>;
  installation?: boolean;
  releasedWriter?: boolean;
  globalOptions?: boolean;
  hidden?: boolean;
  load: () => Promise<(context: CliContext) => void | Promise<void>>;
}

const registrations = new Map<string, Registration>();

/** Directory entries own their metadata and execution, without a central verb list. */
export function registerCommand(entry: Registration): void {
  if (registrations.has(entry.name)) throw new Error(`Duplicate command: ${entry.name}`);
  registrations.set(entry.name, entry);
}

export function registeredCommands() {
  return [...registrations.values()].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}
